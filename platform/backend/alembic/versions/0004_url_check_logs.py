"""Add url_check_logs table for tracking User End URL health checks.

Revision ID: 0004_url_check_logs
Revises: 0003_user_monitoring_history
Create Date: 2026-12-10
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0004_url_check_logs"
down_revision = "0003_user_monitoring_history"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "url_check_logs",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("input_url", sa.String(length=512), nullable=False),
        sa.Column("discovered_health_url", sa.String(length=512), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("health_score", sa.Integer(), nullable=False),
        sa.Column("http_status_code", sa.Integer(), nullable=False),
        sa.Column("response_time_ms", sa.Float(), nullable=False),
        sa.Column("issues", sa.JSON(), nullable=False),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_url_check_logs_user_id"), "url_check_logs", ["user_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_url_check_logs_user_id"), table_name="url_check_logs")
    op.drop_table("url_check_logs")
