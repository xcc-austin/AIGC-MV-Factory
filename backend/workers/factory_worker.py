from __future__ import annotations

import logging
import sys
import time
from typing import Any

from infrastructure.mq.rabbitmq import QUEUE_PIPELINE_RUN, rabbitmq_client
from models.orm import init_db
from workflows.mv_factory import run_mv_pipeline_for_job


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    stream=sys.stdout,
)
logger = logging.getLogger("mvfactory.worker")


def handle_pipeline_message(payload: dict[str, Any]) -> None:
    job_id = str(payload.get("job_id") or "").strip()
    if not job_id:
        logger.warning("empty_job_id_in_mq_message payload=%s", payload)
        return
    logger.info("worker_picked_job job_id=%s", job_id)
    run_mv_pipeline_for_job(job_id)


def main() -> None:
    init_db()
    logger.info("factory_worker_starting queue=%s", QUEUE_PIPELINE_RUN)
    while True:
        try:
            rabbitmq_client.consume(QUEUE_PIPELINE_RUN, handle_pipeline_message, prefetch=1)
        except KeyboardInterrupt:
            logger.info("factory_worker_stopped")
            break
        except Exception as exc:
            logger.warning("rabbitmq_connection_lost_retrying err=%s", exc)
            time.sleep(3)


if __name__ == "__main__":
    main()
