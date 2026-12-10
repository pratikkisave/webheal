"""Add subscription plan column to users table.

Revision ID: 0002_add_user_plan
Revises: 0001_initial_schema
Create Date: 2026-12-10
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0002_add_user_plan"
down_revision = "0001_initial_schema"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("plan", sa.String(length=32), nullable=False, server_default="free"),
    )


def downgrade() -> None:
    op.drop_column("users", "plan")
