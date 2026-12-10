"""Add auth_provider column to users table.

Revision ID: 0006_user_auth_provider
Revises: 0005_user_portal_features
Create Date: 2026-12-10
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0006_user_auth_provider"
down_revision = "0005_user_portal_features"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("auth_provider", sa.String(length=32), nullable=False, server_default="local"),
    )


def downgrade() -> None:
    op.drop_column("users", "auth_provider")
