"""Add owner_user_id, last_login_at, and plan_subscriptions history table.

Revision ID: 0003_user_monitoring_history
Revises: 0002_add_user_plan
Create Date: 2026-12-10
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0003_user_monitoring_history"
down_revision = "0002_add_user_plan"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("applications", sa.Column("owner_user_id", sa.Integer(), nullable=True))
    op.create_index(
        op.f("ix_applications_owner_user_id"), "applications", ["owner_user_id"], unique=False
    )
    op.add_column(
        "users", sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_table(
        "plan_subscriptions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("previous_plan", sa.String(length=32), nullable=False),
        sa.Column("plan_id", sa.String(length=32), nullable=False),
        sa.Column("billing_cycle", sa.String(length=32), nullable=False),
        sa.Column("amount_usd", sa.Float(), nullable=False),
        sa.Column("subscribed_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        op.f("ix_plan_subscriptions_user_id"), "plan_subscriptions", ["user_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_plan_subscriptions_user_id"), table_name="plan_subscriptions")
    op.drop_table("plan_subscriptions")
    op.drop_column("users", "last_login_at")
    op.drop_index(op.f("ix_applications_owner_user_id"), table_name="applications")
    op.drop_column("applications", "owner_user_id")
