"""Unified REST and WebSocket API routes for the Web Application Self-Healing Platform."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect, status
from fastapi.responses import PlainTextResponse
from prometheus_client import Counter
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.rate_limit import rate_limit
from app.core.security import hash_password, verify_password
from app.modules.advisor.chatbot import TroubleshootingAdvisor
from app.modules.alerts.notifier import ensure_alert_settings
from app.modules.auth.dependencies import (
    get_current_user,
    get_user_workspace_account,
    require_admin,
)
from app.modules.auth.schemas import (
    GoogleAuthRequest,
    LoginRequest,
    PasswordChangeRequest,
    RegisterRequest,
    TokenResponse,
    UserProfileUpdateRequest,
    UserResponse,
)
from app.modules.auth.service import authenticate_user, issue_token_for_user
from app.modules.knowledge.analytics import KnowledgeAnalytics
from app.modules.knowledge.models import (
    AlertSettings,
    AppDeleteOtp,
    Application,
    ContactInquiry,
    Incident,
    MetricSample,
    NotificationRecord,
    PlanSubscriptionLog,
    RecoveryActionLog,
    RecoveryPolicy,
    ThresholdRule,
    UrlCheckLog,
    User,
    UserAlertPreference,
)
from app.modules.monitoring.collector import ensure_default_rules
from app.modules.premium.intelligence import PremiumAgentSuite
from app.modules.recovery.policy import ensure_default_policies
from app.modules.url_probe.inspector import WebUrlHealthInspector

router = APIRouter()

URL_PROBES_TOTAL = Counter(
    "healx_url_probes_total",
    "Total pre-flight web URL probes executed",
    ["mode", "status"],
)
DELETE_OTPS_TOTAL = Counter(
    "healx_delete_otps_total",
    "Total deletion OTP challenges issued",
)
CONTACT_INQUIRIES_TOTAL = Counter(
    "healx_contact_inquiries_total",
    "Total Contact 2 support inquiries persisted",
    ["topic"],
)
analytics = KnowledgeAnalytics()
url_inspector = WebUrlHealthInspector()
premium_suite = PremiumAgentSuite()
advisor = TroubleshootingAdvisor()


class AppCreateRequest(BaseModel):
    """Payload to register a monitored application."""

    name: str = Field(min_length=2, max_length=120)
    base_url: str
    health_url: str
    container_name: str
    image: str = "selfheal-target-app:1.0.0"
    last_stable_image: str = "selfheal-target-app:1.0.0"


class RuleCreateRequest(BaseModel):
    """Payload to create a threshold rule."""

    app_id: int
    metric_name: str
    operator: str = Field(default="gt", pattern="^(gt|gte|lt|lte|eq)$")
    threshold_value: float
    consecutive_required: int = Field(default=1, ge=1, le=20)
    severity: str = Field(default="HIGH", pattern="^(LOW|MEDIUM|HIGH|CRITICAL)$")
    enabled: bool = True


class RuleUpdateRequest(BaseModel):
    """Payload to update an existing threshold rule."""

    operator: str | None = Field(default=None, pattern="^(gt|gte|lt|lte|eq)$")
    threshold_value: float | None = None
    consecutive_required: int | None = Field(default=None, ge=1, le=20)
    severity: str | None = Field(default=None, pattern="^(LOW|MEDIUM|HIGH|CRITICAL)$")
    enabled: bool | None = None


class PolicyUpdateRequest(BaseModel):
    """Payload to update a recovery policy."""

    actions: list[str] = Field(min_length=1)
    cooldown_seconds: int = Field(default=30, ge=0, le=3600)
    max_attempts: int = Field(default=3, ge=1, le=10)
    enabled: bool = True


class AlertSettingsUpdateRequest(BaseModel):
    """Payload to update notification channels and triggers."""

    email_enabled: bool = True
    slack_enabled: bool = True
    telegram_enabled: bool = True
    notify_on_detect: bool = True
    notify_on_resolve: bool = True
    notify_on_escalate: bool = True
    admin_email: str = ""
    slack_webhook_url: str = ""
    telegram_chat_id: str = ""


class UrlProbeRequest(BaseModel):
    """Payload to run a pre-flight health check against any web application URL."""

    url: str = Field(min_length=4, max_length=512)


class UrlOnboardRequest(BaseModel):
    """Payload to pre-flight check a web application URL and onboard it."""

    name: str = Field(min_length=2, max_length=120)
    url: str = Field(min_length=4, max_length=512)
    container_name: str = Field(default="external-web-app", min_length=2, max_length=120)


class OrchestratorModeRequest(BaseModel):
    """Payload to switch agent execution mode between autonomous and dry-run shadow."""

    dry_run_mode: bool


class PlanSubscribeRequest(BaseModel):
    """Payload to activate a monitoring subscription plan."""

    plan_id: str = Field(pattern="^(free|pro|enterprise)$")
    billing_cycle: str = Field(default="monthly", pattern="^(monthly|annual)$")


MONITORING_PLANS: list[dict[str, Any]] = [
    {
        "id": "free",
        "name": "Starter Check",
        "monthly_price": 0,
        "annual_price": 0,
        "tagline": "Manual URL pre-flight health checks for developers",
        "features": [
            "On-demand Web URL Health Probe (/health, DNS, TLS, Latency)",
            "0–100 Instant Health Score & Recommendations",
            "HTTP Status & JSON Payload Inspection",
        ],
    },
    {
        "id": "pro",
        "name": "Pro Self-Healing",
        "monthly_price": 29,
        "annual_price": 24,
        "tagline": "24/7 continuous monitoring + autonomous recovery for production apps",
        "highlighted": True,
        "features": [
            "Everything in Starter Check",
            "Continuous 5s MAPE-K Monitoring & ML Anomaly Detection",
            "Autonomous Recovery (Restart, Rollback, DB Reconnect, Cache Flush)",
            "SLO Error-Budget & Predictive Breach Forecasting",
            "Slack, Telegram & Email Instant Incident Alerts",
        ],
    },
    {
        "id": "enterprise",
        "name": "Enterprise SRE Agent",
        "monthly_price": 99,
        "annual_price": 79,
        "tagline": "Multi-app high availability, auto-scaling & executive postmortems",
        "features": [
            "Everything in Pro Self-Healing",
            "Nginx Active/Standby Failover & Replica Scale-Out",
            "Automated AI Post-Incident Postmortem Reports (.md)",
            "Custom Threshold Rules & Preferred-Action Policy Learning",
            "Unlimited Monitored Applications & Priority Escalation",
        ],
    },
]


def _get_runtime(request: Request) -> Any:
    """Retrieve shared runtime container from FastAPI app state."""
    return request.app.state.runtime


# ---------- Auth Routes ----------


@router.post("/api/auth/register", response_model=UserResponse, status_code=201, tags=["Auth"])
async def register(
    payload: RegisterRequest, db: AsyncSession = Depends(get_db)
) -> UserResponse:
    """Register a new viewer user account."""
    existing = (
        await db.execute(select(User).where(User.email == payload.email))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="Email is already registered")

    user = User(
        email=payload.email,
        full_name=payload.full_name,
        hashed_password=hash_password(payload.password),
        role="viewer",
        plan="free",
        is_active=True,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return UserResponse(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        plan=user.plan,
        is_active=user.is_active,
    )


@router.post("/api/auth/login", response_model=TokenResponse, tags=["Auth"])
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)) -> TokenResponse:
    """Authenticate credentials and issue a JWT bearer token."""
    user = await authenticate_user(db, payload.email, payload.password)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if payload.portal == "admin" and user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: Admin credentials required for the Admin portal.",
        )
    if payload.portal == "user" and user.role != "viewer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: Admin accounts must sign in via the Admin tab.",
        )
    user.last_login_at = datetime.now(timezone.utc)
    await db.commit()
    token = issue_token_for_user(user)
    return TokenResponse(
        access_token=token,
        role=user.role,
        email=user.email,
        full_name=user.full_name,
        plan=user.plan,
    )


@router.get("/api/auth/providers")
async def auth_providers(runtime: Any = Depends(_get_runtime)) -> dict[str, Any]:
    """Return available OAuth / auth provider configuration for the Login page."""
    google_client_id = (runtime.settings.google_client_id or "").strip()
    dev_google = (
        bool(runtime.settings.dev_google_auth_enabled)
        and runtime.settings.environment != "production"
    )
    return {
        "google_enabled": bool(google_client_id),
        "google_client_id": google_client_id,
        "dev_google_auth_enabled": dev_google,
    }


async def _verify_google_id_token(id_token: str, expected_client_id: str) -> dict[str, Any]:
    """Verify a Google Identity Services ID token via Google's tokeninfo endpoint."""
    async with httpx.AsyncClient(timeout=6.0) as client:
        resp = await client.get(
            "https://oauth2.googleapis.com/tokeninfo",
            params={"id_token": id_token},
        )
    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google ID token",
        )
    claims = resp.json()
    if expected_client_id and claims.get("aud") != expected_client_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google token audience mismatch",
        )
    if str(claims.get("email_verified", "")).lower() != "true" or not claims.get("email"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google account email is not verified",
        )
    return claims


async def _verify_google_access_token(access_token: str, expected_client_id: str) -> dict[str, Any]:
    """Verify a Google OAuth2 access token via tokeninfo + userinfo endpoints."""
    async with httpx.AsyncClient(timeout=6.0) as client:
        if expected_client_id:
            tinfo = await client.get(
                "https://www.googleapis.com/oauth2/v3/tokeninfo",
                params={"access_token": access_token},
            )
            if tinfo.status_code != 200:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid Google access token",
                )
            tclaims = tinfo.json()
            aud = tclaims.get("aud") or tclaims.get("azp")
            if aud != expected_client_id:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Google access token audience mismatch",
                )
        resp = await client.get(
            "https://www.googleapis.com/oauth2/v3/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Google access token",
        )
    claims = resp.json()
    if str(claims.get("email_verified", "")).lower() != "true" or not claims.get("email"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google account email is not verified",
        )
    return claims


@router.post("/api/auth/google", response_model=TokenResponse)
async def google_sign_in(
    payload: GoogleAuthRequest,
    runtime: Any = Depends(_get_runtime),
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    """Sign in or auto-register a User Portal account via Google OAuth."""
    google_client_id = (runtime.settings.google_client_id or "").strip()
    dev_google = (
        bool(runtime.settings.dev_google_auth_enabled)
        and runtime.settings.environment != "production"
    )

    if payload.id_token:
        claims = await _verify_google_id_token(payload.id_token, google_client_id)
        email = str(claims["email"]).strip().lower()
        full_name = str(claims.get("name") or email.split("@")[0])
    elif payload.access_token:
        claims = await _verify_google_access_token(payload.access_token, google_client_id)
        email = str(claims["email"]).strip().lower()
        full_name = str(claims.get("name") or email.split("@")[0])
    elif dev_google and not google_client_id and payload.email:
        email = payload.email.strip().lower()
        if "@" not in email or "." not in email.split("@")[-1]:
            raise HTTPException(status_code=400, detail="Enter a valid Google email address")
        full_name = (payload.full_name or email.split("@")[0]).strip()
    else:
        raise HTTPException(
            status_code=400,
            detail="Google OAuth is not configured (set GOOGLE_CLIENT_ID in .env).",
        )

    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user is not None:
        if user.role != "viewer":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Admin accounts must sign in with password on the Admin tab.",
            )
        if not user.is_active:
            raise HTTPException(status_code=403, detail="User account is inactive")
    else:
        user = User(
            email=email,
            full_name=full_name,
            hashed_password=hash_password(uuid.uuid4().hex),
            role="viewer",
            plan="free",
            auth_provider="google",
            is_active=True,
        )
        db.add(user)

    user.last_login_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(user)
    token = issue_token_for_user(user)
    return TokenResponse(
        access_token=token,
        role=user.role,
        email=user.email,
        full_name=user.full_name,
        plan=user.plan,
    )


@router.get("/api/auth/me", response_model=UserResponse, tags=["Auth"])
async def me(current_user: User = Depends(get_current_user)) -> UserResponse:
    """Return the authenticated user's profile."""
    return UserResponse(
        id=current_user.id,
        email=current_user.email,
        full_name=current_user.full_name,
        role=current_user.role,
        plan=current_user.plan,
        auth_provider=current_user.auth_provider,
        is_active=current_user.is_active,
    )


@router.get("/api/user/profile", response_model=UserResponse, tags=["User Workspace"])
async def get_user_profile(
    current_user: User = Depends(get_user_workspace_account),
) -> UserResponse:
    """Return the active User Panel profile without requiring authentication."""
    return UserResponse(
        id=current_user.id,
        email=current_user.email,
        full_name=current_user.full_name,
        role=current_user.role,
        plan=current_user.plan,
        auth_provider=current_user.auth_provider,
        is_active=current_user.is_active,
    )


@router.patch("/api/user/profile", response_model=UserResponse, tags=["User Workspace"])
async def update_user_profile(
    payload: UserProfileUpdateRequest,
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> UserResponse:
    """Update the authenticated user's display name."""
    current_user.full_name = payload.full_name.strip()
    await db.commit()
    await db.refresh(current_user)
    return UserResponse(
        id=current_user.id,
        email=current_user.email,
        full_name=current_user.full_name,
        role=current_user.role,
        plan=current_user.plan,
        auth_provider=current_user.auth_provider,
        is_active=current_user.is_active,
    )


@router.post("/api/user/change-password")
async def change_user_password(
    payload: PasswordChangeRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Change or set the authenticated user's password."""
    if current_user.auth_provider != "google":
        if not payload.current_password or not verify_password(
            payload.current_password, current_user.hashed_password
        ):
            raise HTTPException(status_code=400, detail="Current password is incorrect.")
    current_user.hashed_password = hash_password(payload.new_password)
    await db.commit()
    return {"status": "password_updated"}


# ---------- Applications & Metrics Routes ----------


@router.get("/api/apps")
async def list_applications(
    _: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> list[dict[str, Any]]:
    """List registered applications along with latest telemetry and availability %."""
    apps = (await db.execute(select(Application).order_by(Application.id))).scalars().all()
    results: list[dict[str, Any]] = []
    for app in apps:
        samples = (
            await db.execute(
                select(MetricSample)
                .where(MetricSample.app_id == app.id)
                .order_by(desc(MetricSample.timestamp))
                .limit(100)
            )
        ).scalars().all()
        latest = samples[0] if samples else None
        avail = (
            round((sum(1 for s in samples if s.health_ok) / len(samples)) * 100.0, 2)
            if samples
            else 100.0
        )
        results.append(
            {
                "id": app.id,
                "name": app.name,
                "base_url": app.base_url,
                "health_url": app.health_url,
                "container_name": app.container_name,
                "image": app.image,
                "last_stable_image": app.last_stable_image,
                "status": app.status,
                "is_active": app.is_active,
                "availability_percent": avail,
                "latest_metric": {
                    "timestamp": latest.timestamp.isoformat(),
                    "health_ok": latest.health_ok,
                    "response_time_ms": latest.response_time_ms,
                    "cpu_percent": latest.cpu_percent,
                    "memory_percent": latest.memory_percent,
                    "disk_percent": latest.disk_percent,
                    "error_rate": latest.error_rate,
                    "db_connected": latest.db_connected,
                    "container_status": latest.container_status,
                }
                if latest
                else None,
            }
        )
    return results


@router.post("/api/apps", status_code=201)
async def create_application(
    payload: AppCreateRequest,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Register a new monitored application and seed default threshold rules."""
    existing = (
        await db.execute(select(Application).where(Application.name == payload.name))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="Application already exists")

    app = Application(**payload.model_dump())
    db.add(app)
    await db.flush()
    rules = await ensure_default_rules(db, app.id)
    await db.commit()
    await db.refresh(app)
    return {
        "id": app.id,
        "name": app.name,
        "base_url": app.base_url,
        "health_url": app.health_url,
        "container_name": app.container_name,
        "status": app.status,
        "rules_created": len(rules),
    }


@router.delete("/api/apps/{app_id}")
async def delete_application(
    app_id: int,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Unregister and remove a monitored application."""
    app = (await db.execute(select(Application).where(Application.id == app_id))).scalar_one_or_none()
    if app is None:
        raise HTTPException(status_code=404, detail="Application not found")
    await db.delete(app)
    await db.commit()
    return {"status": "deleted"}


@router.get("/api/apps/{app_id}/metrics")
async def get_application_metrics(
    app_id: int,
    limit: int = Query(default=60, ge=1, le=500),
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Return time-series metrics for an application ordered oldest -> newest."""
    rows = (
        await db.execute(
            select(MetricSample)
            .where(MetricSample.app_id == app_id)
            .order_by(desc(MetricSample.timestamp))
            .limit(limit)
        )
    ).scalars().all()
    return [
        {
            "id": row.id,
            "timestamp": row.timestamp.isoformat(),
            "health_ok": row.health_ok,
            "status_code": row.status_code,
            "response_time_ms": row.response_time_ms,
            "cpu_percent": row.cpu_percent,
            "memory_percent": row.memory_percent,
            "disk_percent": row.disk_percent,
            "error_rate": row.error_rate,
            "db_connected": row.db_connected,
            "container_status": row.container_status,
        }
        for row in reversed(rows)
    ]


@router.post("/api/apps/{app_id}/collect")
async def manual_collect(
    app_id: int,
    runtime_app: Any = Depends(_get_runtime),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Trigger an immediate monitoring + detection cycle for an application."""
    app = (await db.execute(select(Application).where(Application.id == app_id))).scalar_one_or_none()
    if app is None:
        raise HTTPException(status_code=404, detail="Application not found")

    await ensure_default_rules(db, app.id)
    snapshot = await runtime_app.monitoring.collect_for_app(db, app)
    faults = await runtime_app.detector.analyze(db, snapshot)
    await runtime_app.ws_manager.broadcast(
        "metrics_updated", {"app_id": app.id, "app_name": app.name, "snapshot": snapshot.model_dump(mode="json")}
    )
    return {
        "snapshot": snapshot.model_dump(mode="json"),
        "faults": [f.model_dump(mode="json") for f in faults],
    }


@router.post("/api/apps/{app_id}/actions/{action_name}")
async def trigger_manual_recovery(
    app_id: int,
    action_name: str,
    dry_run: bool = False,
    runtime: Any = Depends(_get_runtime),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Allow an admin to manually execute a recovery action on an application."""
    app = (await db.execute(select(Application).where(Application.id == app_id))).scalar_one_or_none()
    if app is None:
        raise HTTPException(status_code=404, detail="Application not found")

    res = await runtime.executor.execute(action_name, app, dry_run=dry_run)
    incident = Incident(
        app_id=app.id,
        fault_type="manual_trigger",
        severity="MEDIUM",
        status="RESOLVED" if res.success else "OPEN",
        diagnosis_confidence=1.0,
        diagnosis_evidence={"triggered_by": "admin"},
        detection_evidence={"manual": True},
        detected_at=datetime.now(timezone.utc),
        diagnosed_at=datetime.now(timezone.utc),
        resolved_at=datetime.now(timezone.utc) if res.success else None,
        mttd_seconds=0.0,
        mttr_seconds=0.0 if res.success else None,
        resolved_by_action=action_name if res.success else None,
        auto_recovered=False,
    )
    db.add(incident)
    await db.flush()

    log = RecoveryActionLog(
        incident_id=incident.id,
        app_id=app.id,
        action_name=action_name,
        attempt_number=1,
        dry_run=res.dry_run,
        success=res.success,
        verified_healthy=res.success,
        details=res.details,
        executed_at=datetime.now(timezone.utc),
        verified_at=datetime.now(timezone.utc) if res.success else None,
    )
    db.add(log)
    await db.commit()
    return {
        "incident_id": incident.id,
        "action_name": res.action_name,
        "success": res.success,
        "dry_run": res.dry_run,
        "details": res.details,
    }


# ---------- Incidents Routes ----------


@router.get("/api/incidents")
async def list_incidents(
    status_filter: str | None = Query(default=None, alias="status"),
    fault_type: str | None = None,
    app_id: int | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """List incidents with optional status, fault_type, and app_id filters."""
    stmt = select(Incident).order_by(desc(Incident.detected_at)).limit(limit)
    if status_filter:
        stmt = stmt.where(Incident.status == status_filter)
    if fault_type:
        stmt = stmt.where(Incident.fault_type == fault_type)
    if app_id is not None:
        stmt = stmt.where(Incident.app_id == app_id)

    incidents = (await db.execute(stmt)).scalars().all()
    apps = {
        a.id: a.name for a in (await db.execute(select(Application))).scalars().all()
    }
    return [
        {
            "id": inc.id,
            "app_id": inc.app_id,
            "app_name": apps.get(inc.app_id, f"app-{inc.app_id}"),
            "fault_type": inc.fault_type,
            "severity": inc.severity,
            "status": inc.status,
            "diagnosis_confidence": inc.diagnosis_confidence,
            "resolved_by_action": inc.resolved_by_action,
            "auto_recovered": inc.auto_recovered,
            "mttd_seconds": inc.mttd_seconds,
            "mttr_seconds": inc.mttr_seconds,
            "detected_at": inc.detected_at.isoformat(),
            "diagnosed_at": inc.diagnosed_at.isoformat() if inc.diagnosed_at else None,
            "resolved_at": inc.resolved_at.isoformat() if inc.resolved_at else None,
        }
        for inc in incidents
    ]


@router.get("/api/incidents/{incident_id}")
async def get_incident_detail(
    incident_id: int,
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return full incident timeline (detect -> diagnose -> action -> verify) and evidence."""
    inc = (
        await db.execute(select(Incident).where(Incident.id == incident_id))
    ).scalar_one_or_none()
    if inc is None:
        raise HTTPException(status_code=404, detail="Incident not found")

    app = (
        await db.execute(select(Application).where(Application.id == inc.app_id))
    ).scalar_one_or_none()
    actions = (
        await db.execute(
            select(RecoveryActionLog)
            .where(RecoveryActionLog.incident_id == inc.id)
            .order_by(RecoveryActionLog.attempt_number)
        )
    ).scalars().all()

    timeline: list[dict[str, Any]] = [
        {
            "stage": "DETECT",
            "timestamp": inc.detected_at.isoformat(),
            "summary": f"Detected fault triggers for {inc.fault_type}",
            "evidence": inc.detection_evidence,
        }
    ]
    if inc.diagnosed_at:
        timeline.append(
            {
                "stage": "DIAGNOSE",
                "timestamp": inc.diagnosed_at.isoformat(),
                "summary": f"Classified root cause as {inc.fault_type} (confidence={inc.diagnosis_confidence:.2f})",
                "evidence": inc.diagnosis_evidence,
            }
        )
    for act in actions:
        timeline.append(
            {
                "stage": "EXECUTE",
                "timestamp": act.executed_at.isoformat(),
                "summary": f"Attempt #{act.attempt_number}: {act.action_name} (success={act.success}, dry_run={act.dry_run})",
                "evidence": {"details": act.details},
            }
        )
        if act.verified_at:
            timeline.append(
                {
                    "stage": "VERIFY",
                    "timestamp": act.verified_at.isoformat(),
                    "summary": f"Health verification for {act.action_name}: healthy={act.verified_healthy}",
                    "evidence": {"verified_healthy": act.verified_healthy},
                }
            )

    return {
        "id": inc.id,
        "app_id": inc.app_id,
        "app_name": app.name if app else f"app-{inc.app_id}",
        "fault_type": inc.fault_type,
        "severity": inc.severity,
        "status": inc.status,
        "diagnosis_confidence": inc.diagnosis_confidence,
        "diagnosis_evidence": inc.diagnosis_evidence,
        "detection_evidence": inc.detection_evidence,
        "detected_at": inc.detected_at.isoformat(),
        "diagnosed_at": inc.diagnosed_at.isoformat() if inc.diagnosed_at else None,
        "resolved_at": inc.resolved_at.isoformat() if inc.resolved_at else None,
        "mttd_seconds": inc.mttd_seconds,
        "mttr_seconds": inc.mttr_seconds,
        "resolved_by_action": inc.resolved_by_action,
        "auto_recovered": inc.auto_recovered,
        "actions": [
            {
                "id": act.id,
                "action_name": act.action_name,
                "attempt_number": act.attempt_number,
                "dry_run": act.dry_run,
                "success": act.success,
                "verified_healthy": act.verified_healthy,
                "details": act.details,
                "executed_at": act.executed_at.isoformat(),
                "verified_at": act.verified_at.isoformat() if act.verified_at else None,
            }
            for act in actions
        ],
        "timeline": timeline,
    }


# ---------- Recovery History Routes ----------


@router.get("/api/recovery/history")
async def recovery_history(
    limit: int = Query(default=100, ge=1, le=500),
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Return chronological recovery action execution history."""
    logs = (
        await db.execute(
            select(RecoveryActionLog)
            .order_by(desc(RecoveryActionLog.executed_at))
            .limit(limit)
        )
    ).scalars().all()
    apps = {a.id: a.name for a in (await db.execute(select(Application))).scalars().all()}
    incidents = {i.id: i.fault_type for i in (await db.execute(select(Incident))).scalars().all()}
    return [
        {
            "id": log.id,
            "incident_id": log.incident_id,
            "app_id": log.app_id,
            "app_name": apps.get(log.app_id, f"app-{log.app_id}"),
            "fault_type": incidents.get(log.incident_id, "unknown"),
            "action_name": log.action_name,
            "attempt_number": log.attempt_number,
            "dry_run": log.dry_run,
            "success": log.success,
            "verified_healthy": log.verified_healthy,
            "details": log.details,
            "executed_at": log.executed_at.isoformat(),
            "verified_at": log.verified_at.isoformat() if log.verified_at else None,
        }
        for log in logs
    ]


@router.get("/api/recovery/stats")
async def recovery_stats(
    _: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> list[dict[str, Any]]:
    """Return success rates grouped by recovery action type."""
    summary = await analytics.compute_summary(db)
    return summary["action_stats"]


# ---------- Rules & Policies Routes ----------


@router.get("/api/rules")
async def list_rules(
    app_id: int | None = None,
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """List threshold detection rules."""
    stmt = select(ThresholdRule).order_by(ThresholdRule.app_id, ThresholdRule.id)
    if app_id is not None:
        stmt = stmt.where(ThresholdRule.app_id == app_id)
    rules = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": r.id,
            "app_id": r.app_id,
            "metric_name": r.metric_name,
            "operator": r.operator,
            "threshold_value": r.threshold_value,
            "consecutive_required": r.consecutive_required,
            "severity": r.severity,
            "enabled": r.enabled,
        }
        for r in rules
    ]


@router.post("/api/rules", status_code=201)
async def create_rule(
    payload: RuleCreateRequest,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Create a custom threshold rule (admin only)."""
    rule = ThresholdRule(**payload.model_dump())
    db.add(rule)
    await db.commit()
    await db.refresh(rule)
    return {
        "id": rule.id,
        "app_id": rule.app_id,
        "metric_name": rule.metric_name,
        "operator": rule.operator,
        "threshold_value": rule.threshold_value,
        "consecutive_required": rule.consecutive_required,
        "severity": rule.severity,
        "enabled": rule.enabled,
    }


@router.patch("/api/rules/{rule_id}")
async def update_rule(
    rule_id: int,
    payload: RuleUpdateRequest,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Update an existing threshold rule (admin only)."""
    rule = (
        await db.execute(select(ThresholdRule).where(ThresholdRule.id == rule_id))
    ).scalar_one_or_none()
    if rule is None:
        raise HTTPException(status_code=404, detail="Rule not found")

    for field, value in payload.model_dump(exclude_none=True).items():
        setattr(rule, field, value)
    await db.commit()
    await db.refresh(rule)
    return {
        "id": rule.id,
        "app_id": rule.app_id,
        "metric_name": rule.metric_name,
        "operator": rule.operator,
        "threshold_value": rule.threshold_value,
        "consecutive_required": rule.consecutive_required,
        "severity": rule.severity,
        "enabled": rule.enabled,
    }


@router.delete("/api/rules/{rule_id}")
async def delete_rule(
    rule_id: int,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Delete a threshold rule (admin only)."""
    rule = (
        await db.execute(select(ThresholdRule).where(ThresholdRule.id == rule_id))
    ).scalar_one_or_none()
    if rule is None:
        raise HTTPException(status_code=404, detail="Rule not found")
    await db.delete(rule)
    await db.commit()
    return {"status": "deleted"}


@router.get("/api/policies")
async def list_policies(
    _: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> list[dict[str, Any]]:
    """List recovery policies mapping fault types to ordered action lists."""
    await ensure_default_policies(db)
    await db.commit()
    policies = (await db.execute(select(RecoveryPolicy).order_by(RecoveryPolicy.id))).scalars().all()
    return [
        {
            "id": p.id,
            "fault_type": p.fault_type,
            "actions": p.actions,
            "cooldown_seconds": p.cooldown_seconds,
            "max_attempts": p.max_attempts,
            "enabled": p.enabled,
        }
        for p in policies
    ]


@router.put("/api/policies/{fault_type}")
async def upsert_policy(
    fault_type: str,
    payload: PolicyUpdateRequest,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Create or update a recovery policy for a fault_type (admin only)."""
    policy = (
        await db.execute(select(RecoveryPolicy).where(RecoveryPolicy.fault_type == fault_type))
    ).scalar_one_or_none()
    if policy is None:
        policy = RecoveryPolicy(fault_type=fault_type, **payload.model_dump())
        db.add(policy)
    else:
        policy.actions = payload.actions
        policy.cooldown_seconds = payload.cooldown_seconds
        policy.max_attempts = payload.max_attempts
        policy.enabled = payload.enabled
    await db.commit()
    await db.refresh(policy)
    return {
        "id": policy.id,
        "fault_type": policy.fault_type,
        "actions": policy.actions,
        "cooldown_seconds": policy.cooldown_seconds,
        "max_attempts": policy.max_attempts,
        "enabled": policy.enabled,
    }


# ---------- Reports Routes ----------


@router.get("/api/reports/summary")
async def reports_summary(
    _: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    """Return SLA availability, MTTD, MTTR, auto-recovery %, and comparison metrics."""
    return await analytics.compute_summary(db)


# ---------- Alerts & Notifications Routes ----------


@router.get("/api/alerts/notifications")
async def list_notifications(
    limit: int = Query(default=100, ge=1, le=500),
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Return recent alert notification records."""
    rows = (
        await db.execute(
            select(NotificationRecord)
            .order_by(desc(NotificationRecord.created_at))
            .limit(limit)
        )
    ).scalars().all()
    return [
        {
            "id": r.id,
            "incident_id": r.incident_id,
            "event_type": r.event_type,
            "channel": r.channel,
            "recipient": r.recipient,
            "message": r.message,
            "status": r.status,
            "error": r.error,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


@router.get("/api/alerts/settings")
async def get_alert_settings(
    _: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    """Return current alert channel and trigger configuration."""
    cfg = await ensure_alert_settings(db)
    return {
        "email_enabled": cfg.email_enabled,
        "slack_enabled": cfg.slack_enabled,
        "telegram_enabled": cfg.telegram_enabled,
        "notify_on_detect": cfg.notify_on_detect,
        "notify_on_resolve": cfg.notify_on_resolve,
        "notify_on_escalate": cfg.notify_on_escalate,
        "admin_email": cfg.admin_email,
        "slack_webhook_url": cfg.slack_webhook_url,
        "telegram_chat_id": cfg.telegram_chat_id,
    }


@router.put("/api/alerts/settings")
async def update_alert_settings(
    payload: AlertSettingsUpdateRequest,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Update notification channel configuration (admin only)."""
    cfg = await ensure_alert_settings(db)
    for field, value in payload.model_dump().items():
        setattr(cfg, field, value)
    await db.commit()
    await db.refresh(cfg)
    return {
        "email_enabled": cfg.email_enabled,
        "slack_enabled": cfg.slack_enabled,
        "telegram_enabled": cfg.telegram_enabled,
        "notify_on_detect": cfg.notify_on_detect,
        "notify_on_resolve": cfg.notify_on_resolve,
        "notify_on_escalate": cfg.notify_on_escalate,
        "admin_email": cfg.admin_email,
        "slack_webhook_url": cfg.slack_webhook_url,
        "telegram_chat_id": cfg.telegram_chat_id,
    }


@router.post("/api/alerts/test")
async def send_test_alert(
    runtime: Any = Depends(_get_runtime),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Send a test notification across all enabled alert channels (admin only)."""
    records = await runtime.notifier.dispatch_event(
        db,
        "test_alert",
        {
            "app_name": "platform",
            "message": f"Test alert triggered by {current_user.email}",
        },
    )
    await runtime.ws_manager.broadcast(
        "notification_sent",
        {"event_type": "test_alert", "channels": [r.channel for r in records]},
    )
    return {
        "dispatched": [
            {"channel": r.channel, "status": r.status, "error": r.error} for r in records
        ]
    }


# ---------- Orchestrator Control Routes ----------


@router.get("/api/orchestrator/status")
async def get_orchestrator_status(
    runtime: Any = Depends(_get_runtime),
    _: User = Depends(get_current_user),
) -> dict[str, Any]:
    """Return MAPE-K loop status and metrics."""
    task = runtime.orchestrator._task
    running = task is not None and not task.done()
    return {
        "running": running,
        "cycles_completed": runtime.orchestrator.cycles_completed,
        "last_error": runtime.orchestrator.last_error,
        "interval_seconds": runtime.settings.monitor_interval_seconds,
        "dry_run_mode": runtime.settings.dry_run_mode,
    }


@router.post("/api/orchestrator/tick")
async def run_orchestrator_tick(
    runtime: Any = Depends(_get_runtime),
    _: User = Depends(require_admin),
) -> dict[str, Any]:
    """Trigger one synchronous MAPE-K cycle across all active apps (admin only)."""
    results = await runtime.orchestrator.run_once()
    await runtime.ws_manager.broadcast("metrics_updated", {"results": results})
    return {
        "cycles_completed": runtime.orchestrator.cycles_completed,
        "results": results,
    }


@router.post("/api/orchestrator/start")
async def start_orchestrator(
    runtime: Any = Depends(_get_runtime),
    _: User = Depends(require_admin),
) -> dict[str, str]:
    """Start background MAPE-K loop (admin only)."""
    runtime.orchestrator.start()
    return {"status": "started"}


@router.post("/api/orchestrator/stop")
async def stop_orchestrator(
    runtime: Any = Depends(_get_runtime),
    _: User = Depends(require_admin),
) -> dict[str, str]:
    """Stop background MAPE-K loop (admin only)."""
    await runtime.orchestrator.stop()
    return {"status": "stopped"}


@router.put("/api/orchestrator/mode")
async def set_orchestrator_mode(
    payload: OrchestratorModeRequest,
    runtime: Any = Depends(_get_runtime),
    _: User = Depends(require_admin),
) -> dict[str, Any]:
    """Toggle autonomous recovery execution vs. dry-run shadow mode (admin only)."""
    runtime.settings.dry_run_mode = payload.dry_run_mode
    return {"dry_run_mode": runtime.settings.dry_run_mode}


# ---------- URL Pre-Flight Health Probe & Onboarding ----------


@router.post("/api/probe/url", dependencies=[Depends(rate_limit("url_probe", limit=20, window_seconds=60))], tags=["User Workspace"])
async def probe_web_url(
    payload: UrlProbeRequest,
    runtime: Any = Depends(_get_runtime),
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Perform a deep pre-flight health check on a web application URL and log to user history."""
    try:
        report = await url_inspector.inspect_url(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    URL_PROBES_TOTAL.labels(mode="workspace", status=report.status).inc()

    db.add(
        UrlCheckLog(
            user_id=current_user.id,
            input_url=report.input_url,
            discovered_health_url=report.discovered_health_url,
            status=report.status,
            health_score=report.health_score,
            http_status_code=report.http_status_code,
            response_time_ms=report.response_time_ms,
            issues=report.issues,
        )
    )
    await db.commit()
    await runtime.ws_manager.broadcast(
        "url_checked",
        {
            "user_email": current_user.email,
            "url": report.discovered_health_url,
            "status": report.status,
            "health_score": report.health_score,
            "response_time_ms": report.response_time_ms,
        },
    )
    return report.model_dump(mode="json")


@router.post("/api/apps/onboard-url", status_code=201)
async def onboard_application_via_url(
    payload: UrlOnboardRequest,
    runtime: Any = Depends(_get_runtime),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Check web application health first via URL, then register and begin monitoring."""
    existing = (
        await db.execute(select(Application).where(Application.name == payload.name))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="Application name already exists")

    try:
        report = await url_inspector.inspect_url(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    app = Application(
        name=payload.name,
        base_url=report.normalized_base_url,
        health_url=report.discovered_health_url,
        container_name=payload.container_name,
        status=report.status,
    )
    db.add(app)
    await db.flush()
    rules = await ensure_default_rules(db, app.id)
    await db.commit()
    await db.refresh(app)

    snapshot = await runtime.monitoring.collect_for_app(db, app)
    await runtime.ws_manager.broadcast(
        "app_registered",
        {
            "app_id": app.id,
            "app_name": app.name,
            "owner_user_id": getattr(app, "owner_user_id", None),
            "status": app.status,
        },
    )
    return {
        "application": {
            "id": app.id,
            "name": app.name,
            "base_url": app.base_url,
            "health_url": app.health_url,
            "container_name": app.container_name,
            "status": app.status,
            "rules_created": len(rules),
        },
        "preflight_report": report.model_dump(mode="json"),
        "initial_snapshot": snapshot.model_dump(mode="json"),
    }


# ---------- Premium Agent Intelligence Routes ----------


@router.get("/api/premium/insights")
async def get_premium_insights(
    runtime: Any = Depends(_get_runtime),
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return SLO error budgets, burn rates, risk scores, and predictive breach forecasts."""
    return await premium_suite.compute_insights(
        db, monitor_interval_seconds=runtime.settings.monitor_interval_seconds
    )


@router.get("/api/premium/postmortems/{incident_id}")
async def get_incident_postmortem(
    incident_id: int,
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Generate a structured post-incident postmortem report in JSON and Markdown."""
    report = await premium_suite.generate_postmortem(db, incident_id)
    if report is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    return report


# ---------- User Plans & Subscription Routes ----------


@router.get("/api/plans")
async def list_monitoring_plans() -> list[dict[str, Any]]:
    """Return available monitoring & self-healing subscription tiers."""
    return MONITORING_PLANS


@router.post("/api/plans/subscribe", response_model=UserResponse)
async def subscribe_plan(
    payload: PlanSubscribeRequest,
    runtime: Any = Depends(_get_runtime),
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> UserResponse:
    """Upgrade or switch the authenticated user's web monitoring plan and record history."""
    plan_meta = next((p for p in MONITORING_PLANS if p["id"] == payload.plan_id), None)
    price = (
        float(plan_meta["annual_price"] if payload.billing_cycle == "annual" else plan_meta["monthly_price"])
        if plan_meta
        else 0.0
    )
    previous_plan = current_user.plan
    current_user.plan = payload.plan_id
    db.add(
        PlanSubscriptionLog(
            user_id=current_user.id,
            previous_plan=previous_plan,
            plan_id=payload.plan_id,
            billing_cycle=payload.billing_cycle,
            amount_usd=price,
        )
    )
    await db.commit()
    await db.refresh(current_user)
    await runtime.ws_manager.broadcast(
        "plan_updated",
        {
            "email": current_user.email,
            "plan": current_user.plan,
            "billing_cycle": payload.billing_cycle,
        },
    )
    return UserResponse(
        id=current_user.id,
        email=current_user.email,
        full_name=current_user.full_name,
        role=current_user.role,
        plan=current_user.plan,
        auth_provider=current_user.auth_provider,
        is_active=current_user.is_active,
    )


# ---------- Paid User 24/7 Continuous Monitoring Routes ----------


class UserAppCreateRequest(BaseModel):
    """Payload for a paid user to add a web application for 24/7 continuous monitoring."""

    name: str = Field(min_length=2, max_length=120)
    url: str = Field(min_length=4, max_length=512)


class UserAppSettingsUpdateRequest(BaseModel):
    """Payload to update per-app check interval, maintenance mode, and recovery webhook."""

    check_interval_seconds: int = Field(default=10, ge=5, le=300)
    maintenance_mode: bool = False
    recovery_webhook_url: str = ""
    expected_status_code: int = Field(default=200, ge=100, le=599)


class UserAlertSettingsRequest(BaseModel):
    """Payload to update a user's personal Email/Slack/Telegram alert preferences."""

    email_enabled: bool = True
    slack_enabled: bool = False
    telegram_enabled: bool = False
    notify_email: str = ""
    slack_webhook_url: str = ""
    telegram_chat_id: str = ""


def _make_public_slug(name: str) -> str:
    """Create a URL-safe unique public status page slug."""
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "web-app"
    return f"{base[:40]}-{uuid.uuid4().hex[:6]}"


class AdvisorChatRequest(BaseModel):
    """Payload for asking the AI troubleshooting advisor about strong/unresolved faults."""

    message: str = Field(min_length=1, max_length=1000)
    incident_id: int | None = None
    app_id: int | None = None


class AiSettingsUpdateRequest(BaseModel):
    """Admin payload to configure OpenAI or Gemini API key and model at runtime."""

    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"


@router.get("/api/user/apps")
async def list_user_apps(
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """List applications owned by the authenticated user with 24/7 telemetry summary."""
    apps = (
        await db.execute(
            select(Application)
            .where(Application.owner_user_id == current_user.id)
            .order_by(Application.id)
        )
    ).scalars().all()
    results: list[dict[str, Any]] = []
    for app in apps:
        samples = (
            await db.execute(
                select(MetricSample)
                .where(MetricSample.app_id == app.id)
                .order_by(desc(MetricSample.timestamp))
                .limit(100)
            )
        ).scalars().all()
        latest = samples[0] if samples else None
        avail = (
            round((sum(1 for s in samples if s.health_ok) / len(samples)) * 100.0, 2)
            if samples
            else 100.0
        )
        results.append(
            {
                "id": app.id,
                "name": app.name,
                "public_slug": app.public_slug,
                "base_url": app.base_url,
                "health_url": app.health_url,
                "status": app.status,
                "is_active": app.is_active,
                "check_interval_seconds": app.check_interval_seconds,
                "maintenance_mode": app.maintenance_mode,
                "recovery_webhook_url": app.recovery_webhook_url,
                "expected_status_code": app.expected_status_code,
                "availability_percent": avail,
                "total_checks": len(samples),
                "latest_metric": {
                    "timestamp": latest.timestamp.isoformat(),
                    "health_ok": latest.health_ok,
                    "response_time_ms": latest.response_time_ms,
                    "cpu_percent": latest.cpu_percent,
                    "memory_percent": latest.memory_percent,
                    "error_rate": latest.error_rate,
                }
                if latest
                else None,
            }
        )
    return results


@router.post("/api/user/apps", status_code=201)
async def create_user_monitored_app(
    payload: UserAppCreateRequest,
    runtime: Any = Depends(_get_runtime),
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Allow Pro/Enterprise users to add a web URL for 24/7 continuous monitoring."""
    if current_user.role != "admin" and current_user.plan not in {"pro", "enterprise"}:
        raise HTTPException(
            status_code=403,
            detail="Upgrade to Pro or Enterprise to enable 24/7 continuous web application monitoring.",
        )

    scoped_name = f"u{current_user.id}-{payload.name.strip()}"
    existing = (
        await db.execute(
            select(Application).where(
                (Application.name == payload.name.strip()) | (Application.name == scoped_name)
            )
        )
    ).scalar_one_or_none()
    app_name = scoped_name if existing is not None else payload.name.strip()
    if existing is not None and existing.owner_user_id == current_user.id:
        raise HTTPException(status_code=409, detail="You already monitor an app with this name")

    try:
        report = await url_inspector.inspect_url(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    app = Application(
        owner_user_id=current_user.id,
        name=app_name,
        public_slug=_make_public_slug(payload.name),
        base_url=report.normalized_base_url,
        health_url=report.discovered_health_url,
        container_name=f"user-web-{current_user.id}",
        status=report.status,
    )
    db.add(app)
    await db.flush()
    await ensure_default_rules(db, app.id)
    await db.commit()
    await db.refresh(app)

    snapshot = await runtime.monitoring.collect_for_app(db, app)
    await runtime.ws_manager.broadcast(
        "app_registered",
        {
            "app_id": app.id,
            "app_name": app.name,
            "owner_user_id": current_user.id,
            "status": app.status,
        },
    )
    return {
        "application": {
            "id": app.id,
            "name": app.name,
            "public_slug": app.public_slug,
            "base_url": app.base_url,
            "health_url": app.health_url,
            "status": app.status,
            "check_interval_seconds": app.check_interval_seconds,
            "maintenance_mode": app.maintenance_mode,
            "recovery_webhook_url": app.recovery_webhook_url,
            "expected_status_code": app.expected_status_code,
        },
        "preflight_report": report.model_dump(mode="json"),
        "initial_snapshot": snapshot.model_dump(mode="json"),
    }


@router.patch("/api/user/apps/{app_id}/settings")
async def update_user_app_settings(
    app_id: int,
    payload: UserAppSettingsUpdateRequest,
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Update check interval, maintenance mode, recovery webhook, and expected status for a user app."""
    app = (
        await db.execute(
            select(Application).where(
                Application.id == app_id,
                Application.owner_user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if app is None:
        raise HTTPException(status_code=404, detail="Monitored application not found")

    if payload.recovery_webhook_url and not payload.recovery_webhook_url.startswith(
        ("http://", "https://")
    ):
        raise HTTPException(status_code=400, detail="Recovery webhook URL must start with http:// or https://")

    app.check_interval_seconds = payload.check_interval_seconds
    app.maintenance_mode = payload.maintenance_mode
    app.recovery_webhook_url = payload.recovery_webhook_url.strip()
    app.expected_status_code = payload.expected_status_code
    if not app.public_slug:
        app.public_slug = _make_public_slug(app.name)
    await db.commit()
    await db.refresh(app)
    return {
        "id": app.id,
        "public_slug": app.public_slug,
        "check_interval_seconds": app.check_interval_seconds,
        "maintenance_mode": app.maintenance_mode,
        "recovery_webhook_url": app.recovery_webhook_url,
        "expected_status_code": app.expected_status_code,
    }


@router.post("/api/user/apps/{app_id}/test-webhook")
async def test_user_app_webhook(
    app_id: int,
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Send a test recovery webhook payload for a user-monitored application."""
    app = (
        await db.execute(
            select(Application).where(
                Application.id == app_id,
                Application.owner_user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if app is None:
        raise HTTPException(status_code=404, detail="Monitored application not found")
    if not app.recovery_webhook_url:
        raise HTTPException(status_code=400, detail="No recovery webhook URL configured on this app")

    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                app.recovery_webhook_url,
                json={
                    "event": "test_recovery_webhook",
                    "app_name": app.name,
                    "health_url": app.health_url,
                },
            )
            return {
                "success": 200 <= resp.status_code < 300,
                "status_code": resp.status_code,
                "response_preview": resp.text[:200],
            }
    except httpx.HTTPError as exc:
        return {"success": False, "status_code": 0, "response_preview": str(exc)}


class DeleteAppOtpRequest(BaseModel):
    """OTP verification payload when deleting a user-monitored web app."""

    otp: str = Field(min_length=4, max_length=12)


def _hash_delete_otp(user_id: int, app_id: int, code: str, secret: str) -> str:
    """Compute keyed SHA-256 digest for one-time app deletion OTP verification."""
    raw = f"{user_id}:{app_id}:{code.strip()}:{secret}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


@router.post("/api/user/apps/{app_id}/delete-otp", dependencies=[Depends(rate_limit("delete_otp", limit=5, window_seconds=60))], tags=["User Workspace"])
async def request_user_app_delete_otp(
    app_id: int,
    current_user: User = Depends(get_user_workspace_account),
    runtime: Any = Depends(_get_runtime),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Generate and email a 6-digit one-time OTP required to delete a monitored app."""
    app = (
        await db.execute(
            select(Application).where(
                Application.id == app_id,
                Application.owner_user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if app is None:
        raise HTTPException(status_code=404, detail="Monitored application not found")

    # Invalidate any active unconsumed delete OTPs for this app
    prev_otps = (
        await db.execute(
            select(AppDeleteOtp).where(
                AppDeleteOtp.user_id == current_user.id,
                AppDeleteOtp.app_id == app.id,
                AppDeleteOtp.consumed == False,  # noqa: E712
            )
        )
    ).scalars().all()
    for row in prev_otps:
        row.consumed = True

    code = f"{secrets.randbelow(900000) + 100000}"
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
    challenge = AppDeleteOtp(
        user_id=current_user.id,
        app_id=app.id,
        otp_hash=_hash_delete_otp(current_user.id, app.id, code, runtime.settings.jwt_secret_key),
        attempts=0,
        expires_at=expires_at,
        consumed=False,
    )
    db.add(challenge)
    await db.commit()

    pref = (
        await db.execute(
            select(UserAlertPreference).where(UserAlertPreference.user_id == current_user.id)
        )
    ).scalar_one_or_none()
    recipient = (pref.notify_email if pref and pref.notify_email else "") or current_user.email
    subject = f"[Self-Healing Platform] OTP to Delete '{app.name}'"
    body = (
        f"Hello {current_user.full_name},\n\n"
        f"Use this 6-digit OTP code to confirm deletion of monitored application '{app.name}' ({app.health_url}):\n\n"
        f"OTP: {code}\n\n"
        f"This code expires in 5 minutes. If you did not request this deletion, ignore this message."
    )
    email_status, email_error = await runtime.notifier._send_email(recipient, subject, body)

    # Also deliver via user's Slack/Telegram alert channels if configured
    if pref is not None:
        if pref.slack_enabled and pref.slack_webhook_url:
            await runtime.notifier._send_slack(pref.slack_webhook_url, subject, body)
        if pref.telegram_enabled and pref.telegram_chat_id:
            await runtime.notifier._send_telegram(pref.telegram_chat_id, subject, body)

    DELETE_OTPS_TOTAL.inc()
    response: dict[str, Any] = {
        "status": "otp_sent",
        "delivery": "email" if email_status == "SENT" else "preview",
        "email_status": email_status,
        "email_error": email_error,
        "recipient": recipient,
        "expires_in_seconds": 300,
    }
    if email_status != "SENT" and runtime.settings.environment != "production":
        response["dev_otp_preview"] = code
    return response


@router.delete("/api/user/apps/{app_id}")
async def delete_user_app(
    app_id: int,
    otp: str | None = Query(default=None),
    payload: DeleteAppOtpRequest | None = Body(default=None),
    current_user: User = Depends(get_user_workspace_account),
    runtime: Any = Depends(_get_runtime),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Remove a user-owned monitored web application after OTP verification."""
    app = (
        await db.execute(
            select(Application).where(
                Application.id == app_id,
                Application.owner_user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if app is None:
        raise HTTPException(status_code=404, detail="Monitored application not found")

    submitted_otp = (otp or (payload.otp if payload else "") or "").strip()
    if not submitted_otp:
        raise HTTPException(
            status_code=400,
            detail="OTP verification required before deleting this web application. Request an OTP first.",
        )

    challenge = (
        await db.execute(
            select(AppDeleteOtp)
            .where(
                AppDeleteOtp.user_id == current_user.id,
                AppDeleteOtp.app_id == app.id,
                AppDeleteOtp.consumed == False,  # noqa: E712
            )
            .order_by(desc(AppDeleteOtp.id))
            .limit(1)
        )
    ).scalar_one_or_none()

    if challenge is None:
        raise HTTPException(status_code=400, detail="No active OTP found. Request a new OTP.")

    now = datetime.now(timezone.utc)
    expires_at = challenge.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if now > expires_at:
        challenge.consumed = True
        await db.commit()
        raise HTTPException(status_code=400, detail="OTP expired. Request a new 6-digit OTP.")

    if challenge.attempts >= 5:
        challenge.consumed = True
        await db.commit()
        raise HTTPException(status_code=429, detail="Too many invalid OTP attempts. Request a new OTP.")

    expected_hash = _hash_delete_otp(
        current_user.id, app.id, submitted_otp, runtime.settings.jwt_secret_key
    )
    if not hmac.compare_digest(challenge.otp_hash, expected_hash):
        challenge.attempts += 1
        await db.commit()
        raise HTTPException(status_code=400, detail="Invalid OTP code. Check the code and try again.")

    challenge.consumed = True
    deleted_name = app.name
    await db.delete(app)
    await db.commit()
    await runtime.ws_manager.broadcast(
        "app_deleted",
        {
            "app_id": app_id,
            "app_name": deleted_name,
            "owner_user_id": current_user.id,
        },
    )
    return {"status": "deleted", "app_name": deleted_name}


@router.get("/api/user/apps/{app_id}/metrics")
async def get_user_app_metrics(
    app_id: int,
    limit: int = Query(default=40, ge=1, le=200),
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Return 24/7 telemetry samples for a user-owned web application."""
    app = (
        await db.execute(
            select(Application).where(
                Application.id == app_id,
                Application.owner_user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if app is None:
        raise HTTPException(status_code=404, detail="Monitored application not found")

    rows = (
        await db.execute(
            select(MetricSample)
            .where(MetricSample.app_id == app.id)
            .order_by(desc(MetricSample.timestamp))
            .limit(limit)
        )
    ).scalars().all()
    return [
        {
            "timestamp": row.timestamp.isoformat(),
            "health_ok": row.health_ok,
            "response_time_ms": row.response_time_ms,
            "cpu_percent": row.cpu_percent,
            "memory_percent": row.memory_percent,
            "error_rate": row.error_rate,
        }
        for row in reversed(rows)
    ]


@router.get("/api/user/incidents")
async def list_user_incidents(
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Return recent faults and auto-recoveries for the authenticated user's apps."""
    user_apps = (
        await db.execute(
            select(Application).where(Application.owner_user_id == current_user.id)
        )
    ).scalars().all()
    if not user_apps:
        return []
    app_map = {a.id: a.name for a in user_apps}
    incidents = (
        await db.execute(
            select(Incident)
            .where(Incident.app_id.in_(list(app_map.keys())))
            .order_by(desc(Incident.detected_at))
            .limit(50)
        )
    ).scalars().all()
    return [
        {
            "id": inc.id,
            "app_id": inc.app_id,
            "app_name": app_map.get(inc.app_id, f"app-{inc.app_id}"),
            "fault_type": inc.fault_type,
            "status": inc.status,
            "resolved_by_action": inc.resolved_by_action,
            "mttr_seconds": inc.mttr_seconds,
            "detected_at": inc.detected_at.isoformat(),
        }
        for inc in incidents
    ]


@router.get("/api/user/url-checks")
async def list_user_url_checks(
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Return the authenticated user's own URL health check history."""
    rows = (
        await db.execute(
            select(UrlCheckLog)
            .where(UrlCheckLog.user_id == current_user.id)
            .order_by(desc(UrlCheckLog.checked_at))
            .limit(limit)
        )
    ).scalars().all()
    return [
        {
            "id": r.id,
            "input_url": r.input_url,
            "discovered_health_url": r.discovered_health_url,
            "status": r.status,
            "health_score": r.health_score,
            "http_status_code": r.http_status_code,
            "response_time_ms": r.response_time_ms,
            "issues": r.issues,
            "checked_at": r.checked_at.isoformat(),
        }
        for r in rows
    ]


@router.get("/api/user/billing")
async def get_user_billing_history(
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return current plan and subscription receipt history for the user."""
    logs = (
        await db.execute(
            select(PlanSubscriptionLog)
            .where(PlanSubscriptionLog.user_id == current_user.id)
            .order_by(desc(PlanSubscriptionLog.subscribed_at))
        )
    ).scalars().all()
    return {
        "current_plan": current_user.plan,
        "email": current_user.email,
        "history": [
            {
                "id": l.id,
                "previous_plan": l.previous_plan,
                "plan_id": l.plan_id,
                "billing_cycle": l.billing_cycle,
                "amount_usd": l.amount_usd,
                "subscribed_at": l.subscribed_at.isoformat(),
            }
            for l in logs
        ],
    }


@router.get("/api/user/alerts/settings")
async def get_user_alert_settings(
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Get personal Email/Slack/Telegram notification preferences for the user."""
    pref = (
        await db.execute(
            select(UserAlertPreference).where(UserAlertPreference.user_id == current_user.id)
        )
    ).scalar_one_or_none()
    if pref is None:
        return {
            "email_enabled": True,
            "slack_enabled": False,
            "telegram_enabled": False,
            "notify_email": current_user.email,
            "slack_webhook_url": "",
            "telegram_chat_id": "",
        }
    return {
        "email_enabled": pref.email_enabled,
        "slack_enabled": pref.slack_enabled,
        "telegram_enabled": pref.telegram_enabled,
        "notify_email": pref.notify_email or current_user.email,
        "slack_webhook_url": pref.slack_webhook_url,
        "telegram_chat_id": pref.telegram_chat_id,
    }


@router.put("/api/user/alerts/settings")
async def update_user_alert_settings(
    payload: UserAlertSettingsRequest,
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Save personal alert notification settings (Pro/Enterprise)."""
    if current_user.role != "admin" and current_user.plan not in {"pro", "enterprise"}:
        raise HTTPException(
            status_code=403,
            detail="Upgrade to Pro or Enterprise to configure personal alert channels.",
        )
    pref = (
        await db.execute(
            select(UserAlertPreference).where(UserAlertPreference.user_id == current_user.id)
        )
    ).scalar_one_or_none()
    if pref is None:
        pref = UserAlertPreference(user_id=current_user.id, **payload.model_dump())
        db.add(pref)
    else:
        for field, val in payload.model_dump().items():
            setattr(pref, field, val)
    await db.commit()
    await db.refresh(pref)
    return {
        "email_enabled": pref.email_enabled,
        "slack_enabled": pref.slack_enabled,
        "telegram_enabled": pref.telegram_enabled,
        "notify_email": pref.notify_email,
        "slack_webhook_url": pref.slack_webhook_url,
        "telegram_chat_id": pref.telegram_chat_id,
    }


@router.post("/api/user/alerts/test")
async def send_user_test_alert(
    runtime: Any = Depends(_get_runtime),
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Send a test alert to the user's configured personal channels."""
    pref = (
        await db.execute(
            select(UserAlertPreference).where(UserAlertPreference.user_id == current_user.id)
        )
    ).scalar_one_or_none()
    if pref is None:
        pref = UserAlertPreference(
            user_id=current_user.id,
            email_enabled=True,
            notify_email=current_user.email,
        )
        db.add(pref)
        await db.commit()
        await db.refresh(pref)

    recs = await runtime.notifier.dispatch_user_channels(
        db,
        pref,
        event_type="user_test_alert",
        subject="[Self-Healing Platform] Test Website Alert",
        body=f"Test notification for {current_user.email}'s monitored websites.",
    )
    return {
        "dispatched": [
            {"channel": r.channel, "status": r.status, "error": r.error} for r in recs
        ]
    }


@router.get("/api/user/reports/summary")
async def get_user_sla_summary(
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Compute SLA availability, MTTD, MTTR, and auto-recovery % for user's own apps."""
    apps = (
        await db.execute(
            select(Application).where(Application.owner_user_id == current_user.id).order_by(Application.id)
        )
    ).scalars().all()
    if not apps:
        return {
            "availability_percent": 100.0,
            "total_incidents": 0,
            "auto_recovered_count": 0,
            "auto_recovery_percent": 0.0,
            "average_mttd_seconds": 0.0,
            "average_mttr_seconds": 0.0,
            "per_app": [],
        }

    app_ids = [a.id for a in apps]
    samples = (
        await db.execute(select(MetricSample).where(MetricSample.app_id.in_(app_ids)))
    ).scalars().all()
    incidents = (
        await db.execute(select(Incident).where(Incident.app_id.in_(app_ids)))
    ).scalars().all()

    per_app = []
    for a in apps:
        rows = [s for s in samples if s.app_id == a.id]
        ok = sum(1 for s in rows if s.health_ok)
        avail = round((ok / len(rows)) * 100.0, 2) if rows else 100.0
        per_app.append(
            {
                "app_id": a.id,
                "app_name": a.name,
                "public_slug": a.public_slug,
                "status": a.status,
                "total_samples": len(rows),
                "healthy_samples": ok,
                "availability_percent": avail,
            }
        )

    total_samples = len(samples)
    healthy_samples = sum(1 for s in samples if s.health_ok)
    global_avail = round((healthy_samples / total_samples) * 100.0, 2) if total_samples else 100.0
    mttds = [i.mttd_seconds for i in incidents if i.mttd_seconds is not None]
    mttrs = [i.mttr_seconds for i in incidents if i.mttr_seconds is not None]
    auto_cnt = sum(1 for i in incidents if i.auto_recovered)
    total_inc = len(incidents)

    return {
        "availability_percent": global_avail,
        "total_incidents": total_inc,
        "auto_recovered_count": auto_cnt,
        "auto_recovery_percent": round((auto_cnt / total_inc) * 100.0, 2) if total_inc else 0.0,
        "average_mttd_seconds": round(sum(mttds) / len(mttds), 3) if mttds else 0.0,
        "average_mttr_seconds": round(sum(mttrs) / len(mttrs), 3) if mttrs else 0.0,
        "per_app": per_app,
    }


@router.get("/api/user/postmortems/{incident_id}")
async def get_user_incident_postmortem(
    incident_id: int,
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Generate a downloadable postmortem report for an incident on the user's own app."""
    inc = (
        await db.execute(select(Incident).where(Incident.id == incident_id))
    ).scalar_one_or_none()
    if inc is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    app = (
        await db.execute(
            select(Application).where(
                Application.id == inc.app_id,
                Application.owner_user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()
    if app is None and current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Access denied")
    report = await premium_suite.generate_postmortem(db, incident_id)
    if report is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    return report


# ---------- Public Shareable Status Page & SVG Uptime Badge ----------


@router.get("/api/public/status/{slug}")
async def get_public_status(slug: str, db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    """Public sanitized status page data for a monitored application."""
    app = (
        await db.execute(select(Application).where(Application.public_slug == slug))
    ).scalar_one_or_none()
    if app is None:
        raise HTTPException(status_code=404, detail="Status page not found")

    samples = (
        await db.execute(
            select(MetricSample)
            .where(MetricSample.app_id == app.id)
            .order_by(desc(MetricSample.timestamp))
            .limit(100)
        )
    ).scalars().all()
    latest = samples[0] if samples else None
    avail = (
        round((sum(1 for s in samples if s.health_ok) / len(samples)) * 100.0, 2)
        if samples
        else 100.0
    )
    incidents = (
        await db.execute(
            select(Incident)
            .where(Incident.app_id == app.id)
            .order_by(desc(Incident.detected_at))
            .limit(10)
        )
    ).scalars().all()

    return {
        "app_name": app.name,
        "public_slug": app.public_slug,
        "status": "MAINTENANCE" if app.maintenance_mode else app.status,
        "maintenance_mode": app.maintenance_mode,
        "availability_percent": avail,
        "latest_latency_ms": latest.response_time_ms if latest else None,
        "last_checked_at": latest.timestamp.isoformat() if latest else None,
        "recent_incidents": [
            {
                "fault_type": i.fault_type,
                "status": i.status,
                "mttr_seconds": i.mttr_seconds,
                "detected_at": i.detected_at.isoformat(),
            }
            for i in incidents
        ],
    }


@router.get("/api/public/badge/{slug}.svg")
async def get_public_status_badge(slug: str, db: AsyncSession = Depends(get_db)) -> Response:
    """Return a clean monochrome SVG uptime badge for embedding in READMEs or websites."""
    app = (
        await db.execute(select(Application).where(Application.public_slug == slug))
    ).scalar_one_or_none()
    if app is None:
        label = "not found"
        right_bg = "#52525b"
    else:
        samples = (
            await db.execute(
                select(MetricSample)
                .where(MetricSample.app_id == app.id)
                .order_by(desc(MetricSample.timestamp))
                .limit(100)
            )
        ).scalars().all()
        avail = (
            round((sum(1 for s in samples if s.health_ok) / len(samples)) * 100.0, 1)
            if samples
            else 100.0
        )
        status_txt = "MAINT" if app.maintenance_mode else app.status
        label = f"{status_txt} • {avail}%"
        right_bg = "#09090b" if status_txt == "UP" else "#3f3f46"

    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="190" height="22" role="img" aria-label="uptime: {label}">'
        f'<rect width="74" height="22" rx="4" fill="#27272a"/>'
        f'<rect x="70" width="120" height="22" rx="4" fill="{right_bg}"/>'
        f'<text x="37" y="15" fill="#fafafa" font-family="system-ui,sans-serif" font-size="11" text-anchor="middle">uptime</text>'
        f'<text x="130" y="15" fill="#fafafa" font-family="system-ui,sans-serif" font-size="11" font-weight="bold" text-anchor="middle">{label}</text>'
        f"</svg>"
    )
    return Response(content=svg, media_type="image/svg+xml")


@router.post("/api/public/probe", dependencies=[Depends(rate_limit("url_probe", limit=20, window_seconds=60))], tags=["Telemetry"])
async def public_probe_web_url(
    payload: UrlProbeRequest,
    runtime: Any = Depends(_get_runtime),
) -> dict[str, Any]:
    """Run an immediate live web application health probe from the HEALX AI dashboard."""
    try:
        report = await url_inspector.inspect_url(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    URL_PROBES_TOTAL.labels(mode="public", status=report.status).inc()
    await runtime.ws_manager.broadcast(
        "url_checked",
        {
            "user_email": "guest@healx.ai",
            "url": report.discovered_health_url,
            "status": report.status,
            "health_score": report.health_score,
            "response_time_ms": report.response_time_ms,
        },
    )
    return report.model_dump(mode="json")


@router.get("/api/public/overview")
async def public_overview(db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    """Return aggregate non-sensitive telemetry and SLA overview for the HEALX AI landing dashboard."""
    summary = await analytics.compute_summary(db)
    apps = (
        await db.execute(select(Application).where(Application.is_active.is_(True)).order_by(Application.id))
    ).scalars().all()
    app_cards: list[dict[str, Any]] = []
    first_metrics: list[dict[str, Any]] = []
    for idx, app in enumerate(apps):
        samples = (
            await db.execute(
                select(MetricSample)
                .where(MetricSample.app_id == app.id)
                .order_by(desc(MetricSample.timestamp))
                .limit(40)
            )
        ).scalars().all()
        avail = (
            round((sum(1 for s in samples if s.health_ok) / len(samples)) * 100.0, 2)
            if samples
            else 100.0
        )
        latest = samples[0] if samples else None
        app_cards.append(
            {
                "id": app.id,
                "name": app.name,
                "health_url": app.health_url,
                "status": app.status,
                "availability_percent": avail,
                "latest_metric": {
                    "response_time_ms": round(latest.response_time_ms, 2) if latest else 0.0,
                    "cpu_percent": round(latest.cpu_percent, 2) if latest else 0.0,
                    "memory_percent": round(latest.memory_percent, 2) if latest else 0.0,
                    "error_rate": round(latest.error_rate, 4) if latest else 0.0,
                    "db_connected": latest.db_connected if latest else True,
                },
            }
        )
        if idx == 0 and samples:
            first_metrics = [
                {
                    "timestamp": s.timestamp.isoformat(),
                    "cpu_percent": round(s.cpu_percent, 2),
                    "memory_percent": round(s.memory_percent, 2),
                    "response_time_ms": round(s.response_time_ms, 2),
                    "error_rate": round(s.error_rate, 4),
                }
                for s in reversed(samples)
            ]
    return {"summary": summary, "apps": app_cards, "metrics": first_metrics}


# ---------- Admin Users & Subscription History Analytics ----------


@router.get("/api/admin/users", tags=["Admin Operations"])
async def admin_users_overview(
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return user counts by plan, estimated MRR, monitored apps, and full subscription history."""
    users = (await db.execute(select(User).order_by(User.id))).scalars().all()
    apps = (await db.execute(select(Application))).scalars().all()
    sub_logs = (
        await db.execute(
            select(PlanSubscriptionLog).order_by(desc(PlanSubscriptionLog.subscribed_at))
        )
    ).scalars().all()
    check_logs = (
        await db.execute(select(UrlCheckLog).order_by(desc(UrlCheckLog.checked_at)))
    ).scalars().all()

    apps_by_owner: dict[int, list[dict[str, Any]]] = {}
    user_monitored_apps_count = 0
    for a in apps:
        if a.owner_user_id is not None:
            user_monitored_apps_count += 1
            apps_by_owner.setdefault(a.owner_user_id, []).append(
                {
                    "id": a.id,
                    "name": a.name,
                    "health_url": a.health_url,
                    "status": a.status,
                }
            )

    subs_by_user: dict[int, list[dict[str, Any]]] = {}
    checks_by_user: dict[int, list[dict[str, Any]]] = {}
    user_lookup = {u.id: u for u in users}
    all_subscriptions: list[dict[str, Any]] = []
    for log in sub_logs:
        owner = user_lookup.get(log.user_id)
        entry = {
            "id": log.id,
            "user_id": log.user_id,
            "user_email": owner.email if owner else f"user-{log.user_id}",
            "user_name": owner.full_name if owner else "",
            "previous_plan": log.previous_plan,
            "plan_id": log.plan_id,
            "billing_cycle": log.billing_cycle,
            "amount_usd": log.amount_usd,
            "subscribed_at": log.subscribed_at.isoformat(),
        }
        subs_by_user.setdefault(log.user_id, []).append(entry)
        all_subscriptions.append(entry)

    all_url_checks: list[dict[str, Any]] = []
    for chk in check_logs:
        owner = user_lookup.get(chk.user_id)
        chk_entry = {
            "id": chk.id,
            "user_id": chk.user_id,
            "user_email": owner.email if owner else f"user-{chk.user_id}",
            "input_url": chk.input_url,
            "discovered_health_url": chk.discovered_health_url,
            "status": chk.status,
            "health_score": chk.health_score,
            "http_status_code": chk.http_status_code,
            "response_time_ms": chk.response_time_ms,
            "issues": chk.issues,
            "checked_at": chk.checked_at.isoformat(),
        }
        checks_by_user.setdefault(chk.user_id, []).append(chk_entry)
        all_url_checks.append(chk_entry)

    plan_price_map = {"free": 0.0, "pro": 29.0, "enterprise": 99.0}
    customer_users = [u for u in users if u.role != "admin"]
    free_count = sum(1 for u in customer_users if u.plan == "free")
    pro_count = sum(1 for u in customer_users if u.plan == "pro")
    enterprise_count = sum(1 for u in customer_users if u.plan == "enterprise")
    estimated_mrr = sum(plan_price_map.get(u.plan, 0.0) for u in customer_users)

    user_rows = [
        {
            "id": u.id,
            "email": u.email,
            "full_name": u.full_name,
            "role": u.role,
            "plan": u.plan,
            "is_active": u.is_active,
            "created_at": u.created_at.isoformat(),
            "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None,
            "monitored_apps_count": len(apps_by_owner.get(u.id, [])),
            "monitored_apps": apps_by_owner.get(u.id, []),
            "url_checks_count": len(checks_by_user.get(u.id, [])),
            "url_checks": checks_by_user.get(u.id, [])[:20],
            "subscription_history": subs_by_user.get(u.id, []),
        }
        for u in customer_users
    ]

    return {
        "summary": {
            "total_accounts": len(users),
            "customer_users": len(customer_users),
            "free_users": free_count,
            "pro_users": pro_count,
            "enterprise_users": enterprise_count,
            "paid_subscribers": pro_count + enterprise_count,
            "estimated_mrr_usd": round(estimated_mrr, 2),
            "user_monitored_apps": user_monitored_apps_count,
            "total_url_checks": len(all_url_checks),
        },
        "users": user_rows,
        "subscription_history": all_subscriptions,
        "url_checks": all_url_checks[:100],
    }


@router.get("/api/admin/url-checks", tags=["Admin Operations"])
async def admin_url_checks(
    limit: int = Query(default=100, ge=1, le=500),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Return all web application URL checks performed by users."""
    users = {u.id: u.email for u in (await db.execute(select(User))).scalars().all()}
    rows = (
        await db.execute(
            select(UrlCheckLog).order_by(desc(UrlCheckLog.checked_at)).limit(limit)
        )
    ).scalars().all()
    return [
        {
            "id": r.id,
            "user_id": r.user_id,
            "user_email": users.get(r.user_id, f"user-{r.user_id}"),
            "input_url": r.input_url,
            "discovered_health_url": r.discovered_health_url,
            "status": r.status,
            "health_score": r.health_score,
            "http_status_code": r.http_status_code,
            "response_time_ms": r.response_time_ms,
            "issues": r.issues,
            "checked_at": r.checked_at.isoformat(),
        }
        for r in rows
    ]


class ContactInquiryRequest(BaseModel):
    """Support & enterprise contact request submitted from Contact 2 / About Us."""

    name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=255)
    topic: str = Field(default="Enterprise Self-Healing", max_length=120)
    message: str = Field(min_length=3, max_length=4000)


class ContactInquiryUpdateRequest(BaseModel):
    """Admin status & note update for an incoming ContactInquiry."""

    status: str = Field(pattern="^(OPEN|IN_PROGRESS|RESOLVED)$")
    admin_note: str = Field(default="", max_length=2000)


@router.post(
    "/api/public/contact",
    status_code=201,
    dependencies=[Depends(rate_limit("contact", limit=5, window_seconds=60))],
    tags=["User Workspace"],
)
async def submit_contact_inquiry(
    payload: ContactInquiryRequest,
    runtime: Any = Depends(_get_runtime),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Persist Contact 2 inquiry in PostgreSQL and notify admins if configured."""
    ticket_code = f"HX-{secrets.token_hex(3).upper()}"
    row = ContactInquiry(
        ticket_code=ticket_code,
        name=payload.name.strip(),
        email=payload.email.strip(),
        topic=payload.topic.strip() or "Enterprise Self-Healing",
        message=payload.message.strip(),
        status="OPEN",
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)

    CONTACT_INQUIRIES_TOTAL.labels(topic=row.topic).inc()

    cfg = await ensure_alert_settings(db, runtime.settings)
    if cfg.email_enabled and cfg.admin_email:
        await runtime.notifier._send_email(
            cfg.admin_email,
            f"[HEALX AI Contact] {row.ticket_code} — {row.topic}",
            f"From: {row.name} <{row.email}>\nTopic: {row.topic}\n\n{row.message}",
        )

    await runtime.ws_manager.broadcast(
        "contact_received",
        {
            "ticket_code": row.ticket_code,
            "name": row.name,
            "email": row.email,
            "topic": row.topic,
        },
    )

    return {
        "id": row.id,
        "ticket_code": row.ticket_code,
        "name": row.name,
        "email": row.email,
        "topic": row.topic,
        "message": row.message,
        "status": row.status,
        "created_at": row.created_at.isoformat(),
    }


@router.get("/api/admin/inquiries", tags=["Admin Operations"])
async def list_admin_inquiries(
    limit: int = Query(default=100, ge=1, le=500),
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """List submitted Contact 2 support inquiries newest first (admin only)."""
    rows = (
        await db.execute(
            select(ContactInquiry).order_by(desc(ContactInquiry.created_at)).limit(limit)
        )
    ).scalars().all()
    return [
        {
            "id": r.id,
            "ticket_code": r.ticket_code,
            "name": r.name,
            "email": r.email,
            "topic": r.topic,
            "message": r.message,
            "status": r.status,
            "admin_note": r.admin_note,
            "created_at": r.created_at.isoformat(),
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        }
        for r in rows
    ]


@router.patch("/api/admin/inquiries/{inquiry_id}", tags=["Admin Operations"])
async def update_admin_inquiry(
    inquiry_id: int,
    payload: ContactInquiryUpdateRequest,
    _: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Update status and internal resolution note for a support inquiry (admin only)."""
    row = (
        await db.execute(select(ContactInquiry).where(ContactInquiry.id == inquiry_id))
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Inquiry not found")
    row.status = payload.status
    row.admin_note = payload.admin_note.strip()
    await db.commit()
    await db.refresh(row)
    return {
        "id": row.id,
        "ticket_code": row.ticket_code,
        "status": row.status,
        "admin_note": row.admin_note,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


# ---------- AI Troubleshooting Advisor Chatbot ----------


def _advisor_status_payload(settings_obj: Any) -> dict[str, Any]:
    openai_configured = bool((getattr(settings_obj, "openai_api_key", "") or "").strip())
    gemini_configured = bool((getattr(settings_obj, "gemini_api_key", "") or "").strip())
    return {
        "gemini_configured": gemini_configured,
        "gemini_model": settings_obj.gemini_model,
        "openai_configured": openai_configured,
        "openai_model": getattr(settings_obj, "openai_model", "gpt-4o-mini"),
        "ai_configured": openai_configured or gemini_configured,
        "ai_provider": "openai" if openai_configured else ("gemini" if gemini_configured else "local"),
    }


@router.get("/api/advisor/status", tags=["Advisor & Alerts"])
async def advisor_status(
    runtime: Any = Depends(_get_runtime),
    _: User = Depends(get_user_workspace_account),
) -> dict[str, Any]:
    """Return whether OpenAI or Gemini AI is configured for the troubleshooting chatbot."""
    return _advisor_status_payload(runtime.settings)


@router.put("/api/admin/ai-settings", tags=["Admin Operations"])
async def update_ai_settings(
    payload: AiSettingsUpdateRequest,
    runtime: Any = Depends(_get_runtime),
    _: User = Depends(require_admin),
) -> dict[str, Any]:
    """Update OpenAI or Gemini API key and model in runtime settings (admin only)."""
    raw_gemini = payload.gemini_api_key.strip()
    raw_openai = payload.openai_api_key.strip()

    if raw_openai or "openai_api_key" in payload.model_fields_set:
        runtime.settings.openai_api_key = raw_openai
    elif raw_gemini.startswith("sk-"):
        runtime.settings.openai_api_key = raw_gemini
        runtime.settings.gemini_api_key = ""
    else:
        runtime.settings.gemini_api_key = raw_gemini

    if payload.gemini_model.strip():
        runtime.settings.gemini_model = payload.gemini_model.strip()
    if payload.openai_model.strip():
        runtime.settings.openai_model = payload.openai_model.strip()
    return _advisor_status_payload(runtime.settings)


@router.post("/api/advisor/chat", dependencies=[Depends(rate_limit("advisor_chat", limit=20, window_seconds=60))], tags=["Advisor & Alerts"])
async def advisor_chat(
    payload: AdvisorChatRequest,
    runtime: Any = Depends(_get_runtime),
    current_user: User = Depends(get_user_workspace_account),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Provide context-aware Gemini/playbook remediation advice and exact error context."""
    return await advisor.advise(
        db,
        user=current_user,
        message=payload.message,
        incident_id=payload.incident_id,
        app_id=payload.app_id,
        runtime_settings=runtime.settings,
    )


# ---------- WebSocket Live Stream ----------


@router.websocket("/ws/live")
async def websocket_live(websocket: WebSocket) -> None:
    """WebSocket stream pushing live metrics, faults, resolutions, and escalations."""
    runtime = websocket.app.state.runtime
    await runtime.ws_manager.connect(websocket)
    await websocket.send_json(
        {
            "type": "stream_ready",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data": {"interval_seconds": runtime.settings.monitor_interval_seconds},
        }
    )
    try:
        while True:
            # Keep connection open and handle optional client pings
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        runtime.ws_manager.disconnect(websocket)
