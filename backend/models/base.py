from __future__ import annotations

from datetime import datetime, timezone
from typing import Generator

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from config.settings import ROOT_DIR, settings


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_db_url(raw_url: str) -> str:
    if raw_url.startswith("sqlite:///./"):
        rel = raw_url.removeprefix("sqlite:///./")
        abs_path = (ROOT_DIR / rel).resolve()
        abs_path.parent.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{abs_path}"
    return raw_url


DB_URL = _normalize_db_url(settings.DATABASE_URL)
connect_args = {"check_same_thread": False} if DB_URL.startswith("sqlite") else {}
engine = create_engine(DB_URL, future=True, pool_pre_ping=True, connect_args=connect_args)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def _ensure_mv_job_columns() -> None:
    """Safely add newly introduced columns on existing SQLite/Postgres databases."""
    inspector = inspect(engine)
    if "mv_jobs" not in inspector.get_table_names():
        return
    existing = {col["name"] for col in inspector.get_columns("mv_jobs")}
    json_type = "JSON" if DB_URL.startswith("sqlite") else "JSONB"
    migrations = [
        ("review_provider_name", "VARCHAR(64) NOT NULL DEFAULT 'openai'"),
        ("review_model_name", "VARCHAR(160) NOT NULL DEFAULT ''"),
        ("image_model_name", "VARCHAR(160) NOT NULL DEFAULT ''"),
        ("qa_attempts", "INTEGER NOT NULL DEFAULT 0"),
        ("cancelled", "BOOLEAN NOT NULL DEFAULT FALSE"),
        ("skills_used", f"{json_type} NOT NULL DEFAULT '[]'"),
        ("selected_skills", f"{json_type} NOT NULL DEFAULT '[]'"),
    ]
    with engine.begin() as conn:
        for col_name, col_ddl in migrations:
            if col_name not in existing:
                conn.execute(text(f"ALTER TABLE mv_jobs ADD COLUMN {col_name} {col_ddl}"))


def init_db() -> None:
    # Ensure all entity models are imported so SQLAlchemy registers every table on Base.metadata
    import models.agent_session  # noqa: F401
    import models.auth_session  # noqa: F401
    import models.image  # noqa: F401
    import models.mv_job  # noqa: F401
    import models.style_profile  # noqa: F401
    import models.upload  # noqa: F401
    import models.user_provider  # noqa: F401

    Base.metadata.create_all(bind=engine)
    _ensure_mv_job_columns()


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
