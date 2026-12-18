"""Sliding-window rate limiter with optional Redis backing and in-memory fallback."""

from __future__ import annotations

import asyncio
import time
import uuid
from collections import defaultdict, deque
from typing import Callable

from fastapi import HTTPException, Request, status
from prometheus_client import Counter

from app.core.config import get_settings

RATE_LIMIT_REJECTIONS_TOTAL = Counter(
    "healx_rate_limit_rejections_total",
    "Total open-endpoint requests rejected by sliding-window rate limits",
    ["scope"],
)


class SlidingWindowRateLimiter:
    """Async sliding-window limiter using Redis sorted sets when available, else memory."""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._windows: dict[str, deque[float]] = defaultdict(deque)
        self._redis = None
        self._redis_retry_after: float = 0.0

    def reset(self) -> None:
        """Clear in-memory rate-limit counters (intended for isolated test cleanup)."""
        self._windows.clear()

    async def _try_redis(self, key: str, limit: int, window_seconds: int, now: float) -> int | None:
        """Evaluate sliding window via Redis sorted set; return remaining count or None if unavailable."""
        settings = get_settings()
        if settings.environment == "test" or not settings.redis_url or now < self._redis_retry_after:
            return None
        try:
            import redis.asyncio as aioredis

            if self._redis is None:
                self._redis = aioredis.from_url(
                    settings.redis_url,
                    socket_connect_timeout=0.35,
                    socket_timeout=0.35,
                )
            cutoff = now - window_seconds
            member = f"{now:.6f}:{uuid.uuid4().hex[:8]}"
            pipe = self._redis.pipeline()
            pipe.zremrangebyscore(key, 0, cutoff)
            pipe.zcard(key)
            pipe.zadd(key, {member: now})
            pipe.expire(key, window_seconds + 5)
            results = await pipe.execute()
            current_count = int(results[1])
            if current_count >= limit:
                # Undo optimistic insert when limit reached
                await self._redis.zrem(key, member)
                return -1
            return limit - current_count - 1
        except Exception:
            self._redis_retry_after = now + 60.0
            return None

    async def check(self, scope: str, client_key: str, limit: int, window_seconds: int) -> None:
        """Verify request is within limit for (scope, client_key); raise 429 if exceeded."""
        now = time.monotonic()
        redis_key = f"healx:rl:{scope}:{client_key}"
        redis_remaining = await self._try_redis(redis_key, limit, window_seconds, time.time())
        if redis_remaining is not None:
            if redis_remaining < 0:
                RATE_LIMIT_REJECTIONS_TOTAL.labels(scope=scope).inc()
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Rate limit exceeded for {scope}. Please retry shortly.",
                    headers={"Retry-After": str(window_seconds)},
                )
            return

        mem_key = f"{scope}:{client_key}"
        async with self._lock:
            bucket = self._windows[mem_key]
            cutoff = now - window_seconds
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                retry_after = max(1, int(window_seconds - (now - bucket[0])) + 1)
                RATE_LIMIT_REJECTIONS_TOTAL.labels(scope=scope).inc()
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Rate limit exceeded for {scope}. Try again in {retry_after}s.",
                    headers={"Retry-After": str(retry_after)},
                )
            bucket.append(now)


rate_limiter = SlidingWindowRateLimiter()


def _extract_client_ip(request: Request) -> str:
    """Resolve client address cleanly from X-Forwarded-For or socket peer."""
    forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    if forwarded:
        return forwarded
    return request.client.host if request.client else "unknown"


def rate_limit(scope: str, limit: int = 20, window_seconds: int = 60) -> Callable[[Request], None]:
    """Build a FastAPI dependency enforcing sliding-window rate limiting per client IP."""

    async def _dependency(request: Request) -> None:
        client_ip = _extract_client_ip(request)
        await rate_limiter.check(scope, client_ip, limit, window_seconds)

    return _dependency
