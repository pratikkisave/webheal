"""Application configuration loaded from environment variables."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

_ROOT_ENV = Path(__file__).resolve().parents[4] / ".env"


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
    redis_url: str = "redis://localhost:6379/0"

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

    google_client_id: str = ""
    dev_google_auth_enabled: bool = False


@lru_cache
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
