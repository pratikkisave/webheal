"""Add user_alert_preferences and app monitoring settings/public_slug columns.

Revision ID: 0005_user_portal_features
Revises: 0004_url_check_logs
Create Date: 2026-12-10
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0005_user_portal_features"
down_revision = "0004_url_check_logs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("applications", sa.Column("public_slug", sa.String(length=140), nullable=True))
    op.create_index(op.f("ix_applications_public_slug"), "applications", ["public_slug"], unique=True)
    op.add_column(
        "applications",
        sa.Column("check_interval_seconds", sa.Integer(), nullable=False, server_default="10"),
    )
    op.add_column(
        "applications",
        sa.Column("maintenance_mode", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "applications",
        sa.Column("recovery_webhook_url", sa.String(length=512), nullable=False, server_default=""),
    )
    op.add_column(
        "applications",
        sa.Column("expected_status_code", sa.Integer(), nullable=False, server_default="200"),
    )

    op.create_table(
        "user_alert_preferences",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("email_enabled", sa.Boolean(), nullable=False),
        sa.Column("slack_enabled", sa.Boolean(), nullable=False),
        sa.Column("telegram_enabled", sa.Boolean(), nullable=False),
        sa.Column("notify_email", sa.String(length=255), nullable=False),
        sa.Column("slack_webhook_url", sa.String(length=512), nullable=False),
        sa.Column("telegram_chat_id", sa.String(length=128), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_user_alert_preferences_user_id"),
        "user_alert_preferences",
        ["user_id"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_user_alert_preferences_user_id"), table_name="user_alert_preferences")
    op.drop_table("user_alert_preferences")
    op.drop_column("applications", "expected_status_code")
    op.drop_column("applications", "recovery_webhook_url")
    op.drop_column("applications", "maintenance_mode")
    op.drop_column("applications", "check_interval_seconds")
    op.drop_index(op.f("ix_applications_public_slug"), table_name="applications")
    op.drop_column("applications", "public_slug")
