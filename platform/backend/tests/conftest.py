"""PyTest configuration ensuring tests run against isolated SQLite regardless of root .env."""

from __future__ import annotations

import os

os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///:memory:"
os.environ["ENVIRONMENT"] = "test"
