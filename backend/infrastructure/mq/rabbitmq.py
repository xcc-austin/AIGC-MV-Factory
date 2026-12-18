from __future__ import annotations

import json
import logging
from typing import Any, Callable

from config.settings import settings

logger = logging.getLogger("mvfactory.mq")

try:
    import pika  # type: ignore
except ImportError:  # pragma: no cover
    pika = None


EXCHANGE_NAME = "mv.factory.exchange"
DLX_NAME = "mv.factory.dlx"
DLQ_NAME = "mv.factory.dlq"

QUEUE_PIPELINE_RUN = "mv.pipeline.run"
QUEUE_RENDER_EXECUTE = "mv.render.execute"
QUEUE_QA_RESULT = "mv.qa.result"

ALL_QUEUES = (QUEUE_PIPELINE_RUN, QUEUE_RENDER_EXECUTE, QUEUE_QA_RESULT)


class RabbitMQClient:
    """Durable RabbitMQ publisher/consumer with dead-letter routing and health inspection."""

    def __init__(self, url: str = settings.RABBITMQ_URL):
        self._url = url

    def _connect(self):
        if pika is None:
            raise RuntimeError("pika 未安装，无法连接 RabbitMQ")
        params = pika.URLParameters(self._url)
        params.heartbeat = 60
        params.blocked_connection_timeout = 30
        params.socket_timeout = 3
        return pika.BlockingConnection(params)

    def declare_topology(self, channel) -> None:
        channel.exchange_declare(exchange=DLX_NAME, exchange_type="direct", durable=True)
        channel.queue_declare(queue=DLQ_NAME, durable=True)
        channel.queue_bind(exchange=DLX_NAME, queue=DLQ_NAME, routing_key=DLQ_NAME)

        channel.exchange_declare(exchange=EXCHANGE_NAME, exchange_type="topic", durable=True)
        for queue_name in ALL_QUEUES:
            channel.queue_declare(
                queue=queue_name,
                durable=True,
                arguments={
                    "x-dead-letter-exchange": DLX_NAME,
                    "x-dead-letter-routing-key": DLQ_NAME,
                },
            )
            channel.queue_bind(exchange=EXCHANGE_NAME, queue=queue_name, routing_key=queue_name)

    def publish(self, routing_key: str, payload: dict[str, Any], *, priority: int = 5) -> bool:
        """Publish persistent JSON message to RabbitMQ. Returns False if broker is unreachable."""
        if settings.APP_ENV == "test" or pika is None:
            return False
        connection = None
        try:
            connection = self._connect()
            channel = connection.channel()
            self.declare_topology(channel)
            body = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
            channel.basic_publish(
                exchange=EXCHANGE_NAME,
                routing_key=routing_key,
                body=body,
                properties=pika.BasicProperties(
                    delivery_mode=2,
                    content_type="application/json",
                    priority=priority,
                ),
            )
            logger.info("mq_published routing_key=%s job_id=%s", routing_key, payload.get("job_id"))
            return True
        except Exception as exc:
            logger.warning("mq_publish_failed routing_key=%s err=%s", routing_key, exc)
            return False
        finally:
            if connection and connection.is_open:
                try:
                    connection.close()
                except Exception:
                    pass

    def consume(self, queue_name: str, handler: Callable[[dict[str, Any]], None], *, prefetch: int = 1) -> None:
        """Blocking worker loop consuming durable tasks with ack/nack-to-DLQ."""
        connection = self._connect()
        channel = connection.channel()
        self.declare_topology(channel)
        channel.basic_qos(prefetch_count=prefetch)

        def _on_message(ch, method, properties, body: bytes) -> None:
            try:
                payload = json.loads(body.decode("utf-8"))
                handler(payload)
                ch.basic_ack(delivery_tag=method.delivery_tag)
            except Exception as exc:
                logger.exception("mq_handler_failed queue=%s err=%s", queue_name, exc)
                ch.basic_nack(delivery_tag=method.delivery_tag, requeue=False)

        channel.basic_consume(queue=queue_name, on_message_callback=_on_message)
        logger.info("mq_worker_listening queue=%s", queue_name)
        try:
            channel.start_consuming()
        finally:
            if connection.is_open:
                connection.close()

    def health(self) -> dict[str, Any]:
        if settings.APP_ENV == "test" or pika is None:
            return {"status": "inline_fallback", "queues": {name: {"messages": 0, "consumers": 0} for name in ALL_QUEUES}}
        connection = None
        try:
            connection = self._connect()
            channel = connection.channel()
            self.declare_topology(channel)
            queues: dict[str, dict[str, int]] = {}
            for queue_name in (*ALL_QUEUES, DLQ_NAME):
                declared = channel.queue_declare(queue=queue_name, passive=True)
                queues[queue_name] = {
                    "messages": int(declared.method.message_count),
                    "consumers": int(declared.method.consumer_count),
                }
            return {"status": "connected", "queues": queues}
        except Exception as exc:
            return {
                "status": "disconnected",
                "error": str(exc),
                "queues": {name: {"messages": 0, "consumers": 0} for name in ALL_QUEUES},
            }
        finally:
            if connection and connection.is_open:
                try:
                    connection.close()
                except Exception:
                    pass


rabbitmq_client = RabbitMQClient()
