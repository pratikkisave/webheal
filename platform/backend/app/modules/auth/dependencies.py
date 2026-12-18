"""FastAPI dependencies for strict Admin/JWT auth and auth-free User Panel workspace access."""

from __future__ import annotations

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from prometheus_client import Counter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.security import decode_access_token, hash_password
from app.modules.knowledge.models import User

bearer_scheme = HTTPBearer(auto_error=False)
OPEN_USER_EMAIL = "guest@healx.ai"

AUTH_REJECTIONS_TOTAL = Counter(
    "healx_auth_rejections_total",
    "Total authentication and authorization rejections",
    ["reason"],
)


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Strictly authenticate request via Bearer JWT and return the active User."""
    if credentials is None or not credentials.credentials:
        AUTH_REJECTIONS_TOTAL.labels(reason="missing_token").inc()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication token",
        )
    try:
        payload = decode_access_token(credentials.credentials)
        email = str(payload.get("sub", ""))
    except ValueError as exc:
        AUTH_REJECTIONS_TOTAL.labels(reason="invalid_token").inc()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc

    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user is None or not user.is_active:
        AUTH_REJECTIONS_TOTAL.labels(reason="inactive_or_missing_user").inc()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found or inactive",
        )
    return user


async def require_admin(current_user: User = Depends(get_current_user)) -> User:
    """Ensure the strictly authenticated user has the 'admin' role."""
    if current_user.role != "admin":
        AUTH_REJECTIONS_TOTAL.labels(reason="forbidden_role").inc()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin role required for this operation",
        )
    return current_user


async def get_user_workspace_account(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Return Bearer-authenticated user when provided, or open auth-free User Panel account."""
    if credentials is not None and credentials.credentials:
        return await get_current_user(credentials=credentials, db=db)

    guest = (
        await db.execute(select(User).where(User.email == OPEN_USER_EMAIL))
    ).scalar_one_or_none()
    if guest is None:
        guest = User(
            email=OPEN_USER_EMAIL,
            full_name="HEALX User Workspace",
            hashed_password=hash_password("healx-open-user-workspace"),
            role="viewer",
            plan="pro",
            is_active=True,
        )
        db.add(guest)
        await db.commit()
        await db.refresh(guest)
    elif not guest.is_active:
        guest.is_active = True
        await db.commit()
        await db.refresh(guest)
    return guest
