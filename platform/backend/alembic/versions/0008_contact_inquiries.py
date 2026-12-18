"""Add contact_inquiries table for Contact 2 / About Us inquiry persistence."""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "contact_inquiries",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("ticket_code", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("topic", sa.String(length=120), nullable=False, server_default="Enterprise Self-Healing"),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="OPEN"),
        sa.Column("admin_note", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_contact_inquiries_ticket_code", "contact_inquiries", ["ticket_code"], unique=True)
    op.create_index("ix_contact_inquiries_email", "contact_inquiries", ["email"])


def downgrade() -> None:
    op.drop_index("ix_contact_inquiries_email", table_name="contact_inquiries")
    op.drop_index("ix_contact_inquiries_ticket_code", table_name="contact_inquiries")
    op.drop_table("contact_inquiries")
