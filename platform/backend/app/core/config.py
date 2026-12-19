"""Application configuration loaded from environment variables."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_ROOT_ENV = Path(__file__).resolve().parents[4] / ".env"


def normalize_database_url(url: str) -> tuple[str, bool]:
    """Normalize Postgres URLs (e.g. Supabase postgresql://) for SQLAlchemy asyncpg.

    Returns `(normalized_url, ssl_required)`.
    """
    cleaned = (url or "").strip()
    ssl_required = False
    if cleaned.startswith("postgres://"):
        cleaned = "postgresql+asyncpg://" + cleaned[len("postgres://") :]
    elif cleaned.startswith("postgresql://"):
        cleaned = "postgresql+asyncpg://" + cleaned[len("postgresql://") :]

    parts = urlsplit(cleaned)
    hostname = (parts.hostname or "").lower()
    if hostname.endswith(".supabase.co") or hostname.endswith(".supabase.com"):
        ssl_required = True

    if parts.query:
        kept_params: list[tuple[str, str]] = []
        for k, v in parse_qsl(parts.query, keep_blank_values=True):
            if k.lower() == "sslmode":
                if v.lower() in {"require", "verify-ca", "verify-full"}:
                    ssl_required = True
                continue
            if k.lower() == "channel_binding":
                continue
            kept_params.append((k, v))
        cleaned = urlunsplit(
            (parts.scheme, parts.netloc, parts.path, urlencode(kept_params), parts.fragment)
        )

    return cleaned, ssl_required


def get_engine_connect_args(database_url: str, ssl_required: bool = False) -> dict[str, Any]:
    """Build SQLAlchemy async engine connect_args (Supabase TLS + PgBouncer compatibility)."""
    normalized, detected_ssl = normalize_database_url(database_url)
    if not normalized.startswith("postgresql+asyncpg://"):
        return {}
    if ssl_required or detected_ssl:
        return {"ssl": "require", "statement_cache_size": 0}
    return {}


class Settings(BaseSettings):
    """Platform configuration settings."""

    model_config = SettingsConfigDict(
        env_file=(".env", str(_ROOT_ENV)),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    environment: str = "development"
    log_level: str = "INFO"

    database_url: str = "sqlite+aiosqlite:///./selfheal_dev.db"
    database_ssl: bool = False
    redis_url: str = "redis://localhost:6379/0"

    @model_validator(mode="after")
    def _normalize_db_settings(self) -> "Settings":
        normalized, detected_ssl = normalize_database_url(self.database_url)
        self.database_url = normalized
        if detected_ssl:
            self.database_ssl = True
        return self

    jwt_secret_key: str = "dev-insecure-secret-change-in-env"
    jwt_algorithm: str = "HS256"
    jwt_access_token_expire_minutes: int = 60

    default_admin_email: str = "admin@selfheal.local"
    default_admin_password: str = "change_me_admin_password"

    monitor_interval_seconds: int = 5
    recovery_cooldown_seconds: int = 30
    recovery_max_attempts: int = 3
    verification_window_seconds: int = 20
    verification_poll_seconds: int = 3
    dry_run_mode: bool = False

    nginx_upstream_conf_path: str = "/etc/nginx/conf.d/upstream.conf"
    nginx_container_name: str = "selfheal-nginx"

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = "alerts@selfheal.local"
    alert_admin_email: str = "admin@selfheal.local"
    slack_webhook_url: str = ""
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""

    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"

    google_client_id: str = ""
    dev_google_auth_enabled: bool = False


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
