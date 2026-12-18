from __future__ import annotations

import json
import logging
import queue
import threading
import time
from contextlib import contextmanager
from typing import Any, Iterator

from config.settings import settings

logger = logging.getLogger("mvfactory.redis")

try:
    import redis  # type: ignore
except ImportError:  # pragma: no cover
    redis = None


class RedisBus:
    """Redis state cache, distributed lock, and Pub/Sub event bus with in-memory fallback."""

    def __init__(self, url: str = settings.REDIS_URL):
        self._url = url
        self._client: Any = None
        self._fallback_store: dict[str, str] = {}
        self._fallback_locks: set[str] = set()
        self._fallback_lock_mutex = threading.Lock()
        self._fallback_subscribers: dict[str, list[queue.Queue[str]]] = {}
        self._sub_mutex = threading.Lock()
        self._connected = False

    def _ensure_client(self) -> Any | None:
        if settings.APP_ENV == "test" or redis is None:
            return None
        if self._client is None:
            try:
                client = redis.Redis.from_url(self._url, decode_responses=True, socket_connect_timeout=1.5)
                client.ping()
                self._client = client
                self._connected = True
            except Exception:
                self._connected = False
                return None
        return self._client

    def health(self) -> dict[str, Any]:
        client = self._ensure_client()
        if client is None:
            return {"status": "fallback_memory", "url": self._url}
        try:
            info = client.info("server")
            return {
                "status": "connected",
                "version": info.get("redis_version", "unknown"),
                "url": self._url,
            }
        except Exception as exc:
            self._client = None
            return {"status": "degraded", "error": str(exc)}

    def set_raw(self, key: str, value: str, ttl_seconds: int = 600) -> None:
        client = self._ensure_client()
        if client is not None:
            try:
                client.setex(key, ttl_seconds, value)
                return
            except Exception as exc:
                logger.warning("redis_set_raw_failed key=%s err=%s", key, exc)
        self._fallback_store[key] = value

    def get_raw(self, key: str) -> str | None:
        client = self._ensure_client()
        if client is not None:
            try:
                val = client.get(key)
                if val is not None:
                    return val
            except Exception:
                pass
        return self._fallback_store.get(key)

    def delete_key(self, key: str) -> None:
        client = self._ensure_client()
        if client is not None:
            try:
                client.delete(key)
            except Exception:
                pass
        self._fallback_store.pop(key, None)

    def mark_job_cancelled(self, job_id: str) -> None:
        self.set_raw(f"mv:job:{job_id}:cancelled", "1", ttl_seconds=3600)

    def is_job_cancelled(self, job_id: str) -> bool:
        return self.get_raw(f"mv:job:{job_id}:cancelled") == "1"

    def set_job_progress(self, job_id: str, payload: dict[str, Any], ttl_seconds: int = 86400) -> None:
        encoded = json.dumps(payload, ensure_ascii=False, default=str)
        key = f"mv:job:{job_id}:progress"
        client = self._ensure_client()
        if client is not None:
            try:
                client.setex(key, ttl_seconds, encoded)
                return
            except Exception as exc:
                logger.warning("redis_set_failed key=%s err=%s", key, exc)
        self._fallback_store[key] = encoded

    def get_job_progress(self, job_id: str) -> dict[str, Any] | None:
        key = f"mv:job:{job_id}:progress"
        client = self._ensure_client()
        raw: str | None = None
        if client is not None:
            try:
                raw = client.get(key)
            except Exception:
                raw = None
        if raw is None:
            raw = self._fallback_store.get(key)
        if not raw:
            return None
        try:
            return json.loads(raw)
        except ValueError:
            return None

    def publish_event(self, job_id: str, event: dict[str, Any]) -> None:
        envelope = {
            "job_id": job_id,
            "timestamp": time.time(),
            **event,
        }
        encoded = json.dumps(envelope, ensure_ascii=False, default=str)
        channels = [f"mv:job:{job_id}:events", "mv:factory:events"]
        client = self._ensure_client()
        if client is not None:
            try:
                for channel in channels:
                    client.publish(channel, encoded)
                return
            except Exception as exc:
                logger.warning("redis_publish_failed job_id=%s err=%s", job_id, exc)
        with self._sub_mutex:
            for channel in channels:
                for subscriber in list(self._fallback_subscribers.get(channel, [])):
                    try:
                        subscriber.put_nowait(encoded)
                    except queue.Full:
                        pass

    def subscribe(self, channel: str, timeout_seconds: float = 15.0) -> Iterator[str | None]:
        """Yield JSON event strings from Redis Pub/Sub (or None on heartbeat timeout)."""
        client = self._ensure_client()
        if client is not None:
            pubsub = client.pubsub(ignore_subscribe_messages=True)
            pubsub.subscribe(channel)
            try:
                while True:
                    message = pubsub.get_message(timeout=timeout_seconds)
                    if message and isinstance(message.get("data"), str):
                        yield message["data"]
                    else:
                        yield None
            finally:
                try:
                    pubsub.unsubscribe(channel)
                    pubsub.close()
                except Exception:
                    pass
            return

        local_q: queue.Queue[str] = queue.Queue(maxsize=200)
        with self._sub_mutex:
            self._fallback_subscribers.setdefault(channel, []).append(local_q)
        try:
            while True:
                try:
                    yield local_q.get(timeout=timeout_seconds)
                except queue.Empty:
                    yield None
        finally:
            with self._sub_mutex:
                subscribers = self._fallback_subscribers.get(channel, [])
                if local_q in subscribers:
                    subscribers.remove(local_q)

    @contextmanager
    def job_lock(self, job_id: str, ttl_seconds: int = 900) -> Iterator[bool]:
        """Acquire a distributed lock so two workers never process the same job concurrently."""
        lock_key = f"mv:lock:job:{job_id}"
        client = self._ensure_client()
        if client is not None:
            acquired = bool(client.set(lock_key, "1", nx=True, ex=ttl_seconds))
            try:
                yield acquired
            finally:
                if acquired:
                    try:
                        client.delete(lock_key)
                    except Exception:
                        pass
            return

        with self._fallback_lock_mutex:
            if lock_key in self._fallback_locks:
                acquired = False
            else:
                self._fallback_locks.add(lock_key)
                acquired = True
        try:
            yield acquired
        finally:
            if acquired:
                with self._fallback_lock_mutex:
                    self._fallback_locks.discard(lock_key)


redis_bus = RedisBus()
