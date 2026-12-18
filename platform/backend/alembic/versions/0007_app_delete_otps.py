"""Add app_delete_otps table for OTP-verified web application deletion."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006_user_auth_provider"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "app_delete_otps",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("app_id", sa.Integer(), sa.ForeignKey("applications.id", ondelete="CASCADE"), nullable=False),
        sa.Column("otp_hash", sa.String(length=128), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_app_delete_otps_user_id", "app_delete_otps", ["user_id"])
    op.create_index("ix_app_delete_otps_app_id", "app_delete_otps", ["app_id"])


def downgrade() -> None:
    op.drop_index("ix_app_delete_otps_app_id", table_name="app_delete_otps")
    op.drop_index("ix_app_delete_otps_user_id", table_name="app_delete_otps")
    op.drop_table("app_delete_otps")
