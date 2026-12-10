"""Authentication business logic and default admin seeding."""

from __future__ import annotations

import logging

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import create_access_token, hash_password, verify_password
from app.modules.knowledge.models import User

logger = logging.getLogger("selfheal.auth")


async def seed_default_admin(session: AsyncSession) -> User:
    """Create the default admin account from environment settings if absent."""
    settings = get_settings()
    existing = (
        await session.execute(
            select(User).where(User.email == settings.default_admin_email)
        )
    ).scalar_one_or_none()
    if existing is not None:
        return existing

    admin = User(
        email=settings.default_admin_email,
        full_name="Platform Admin",
        hashed_password=hash_password(settings.default_admin_password),
        role="admin",
        plan="enterprise",
        is_active=True,
    )
    session.add(admin)
    await session.commit()
    await session.refresh(admin)
    logger.info("Seeded default admin account: %s", admin.email)
    return admin


async def authenticate_user(
    session: AsyncSession, email: str, password: str
) -> User | None:
    """Verify credentials and return active User or None."""
    user = (
        await session.execute(select(User).where(User.email == email))
    ).scalar_one_or_none()
    if user is None or not user.is_active:
        return None
    if not verify_password(password, user.hashed_password):
        return None
    return user


def issue_token_for_user(user: User) -> str:
    """Issue a signed JWT for an authenticated user."""
    return create_access_token(subject=user.email, role=user.role)
