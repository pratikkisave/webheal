"""Pydantic schemas for Authentication and User Access."""

from __future__ import annotations

from pydantic import BaseModel, Field


class RegisterRequest(BaseModel):
    """User registration request payload."""

    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=6, max_length=128)
    full_name: str = Field(default="Platform User", max_length=120)
    role: str = Field(default="viewer", pattern="^(admin|viewer)$")


class LoginRequest(BaseModel):
    """User login credentials."""

    email: str
    password: str
    portal: str | None = Field(default=None, pattern="^(user|admin)$")


class GoogleAuthRequest(BaseModel):
    """Payload for Google OAuth ID-token, access-token, or dev preview sign-in."""

    id_token: str | None = None
    access_token: str | None = None
    email: str | None = None
    full_name: str | None = None


class TokenResponse(BaseModel):
    """JWT token response with user profile summary."""

    access_token: str
    token_type: str = "bearer"
    role: str
    email: str
    full_name: str
    plan: str = "free"


class UserResponse(BaseModel):
    """Public user profile representation."""

    id: int
    email: str
    full_name: str
    role: str
    plan: str = "free"
    auth_provider: str = "local"
    is_active: bool


class UserProfileUpdateRequest(BaseModel):
    """Payload to update the authenticated user's profile."""

    full_name: str = Field(min_length=2, max_length=120)


class PasswordChangeRequest(BaseModel):
    """Payload to update or set a local account password."""

    current_password: str | None = None
    new_password: str = Field(min_length=6, max_length=128)
