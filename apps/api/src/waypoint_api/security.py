import hmac
import math
import os
import time
from collections import deque
from threading import Lock

from fastapi import HTTPException, Request

INTERNAL_TOKEN_HEADER = "X-Waypoint-Token"
DEFAULT_RATE_LIMIT_PER_MINUTE = 20
_MAX_BUCKETS = 1024
_WINDOW_SECONDS = 60.0


def get_internal_token() -> str:
    return os.getenv("WAYPOINT_INTERNAL_TOKEN", "").strip()


def is_internal_token_valid(provided: str | None, expected: str) -> bool:
    if not provided:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


def get_rate_limit_per_minute() -> int:
    raw = os.getenv("WAYPOINT_RATE_LIMIT_PER_MINUTE", "").strip()
    if not raw:
        return DEFAULT_RATE_LIMIT_PER_MINUTE
    try:
        value = int(raw)
    except ValueError:
        return DEFAULT_RATE_LIMIT_PER_MINUTE
    return value


def get_client_key(request: Request) -> str:
    forwarded_for = request.headers.get("x-forwarded-for", "")
    if forwarded_for:
        first = forwarded_for.split(",", 1)[0].strip()
        if first:
            return first
    return request.client.host if request.client else "unknown"


class SlidingWindowRateLimiter:
    def __init__(self) -> None:
        self._buckets: dict[tuple[str, str], deque[float]] = {}
        self._lock = Lock()

    def check(self, bucket: str, client_key: str, limit_per_minute: int) -> int | None:
        """Record a request and return retry-after seconds if over limit, else None."""
        if limit_per_minute <= 0:
            return None

        now = time.monotonic()
        cutoff = now - _WINDOW_SECONDS
        key = (bucket, client_key)

        with self._lock:
            if len(self._buckets) >= _MAX_BUCKETS and key not in self._buckets:
                stale_keys = [
                    k for k, events in self._buckets.items() if not events or events[-1] <= cutoff
                ]
                for stale_key in stale_keys:
                    self._buckets.pop(stale_key, None)
                if len(self._buckets) >= _MAX_BUCKETS:
                    oldest_key = next(iter(self._buckets))
                    self._buckets.pop(oldest_key, None)

            events = self._buckets.setdefault(key, deque())
            while events and events[0] <= cutoff:
                events.popleft()

            if len(events) >= limit_per_minute:
                retry_after = max(1, math.ceil(_WINDOW_SECONDS - (now - events[0])))
                return retry_after

            events.append(now)
            return None

    def clear(self) -> None:
        with self._lock:
            self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()


def enforce_rate_limit(request: Request, bucket: str) -> None:
    limit = get_rate_limit_per_minute()
    retry_after = rate_limiter.check(bucket, get_client_key(request), limit)
    if retry_after is not None:
        raise HTTPException(
            status_code=429,
            detail="rate limit exceeded; please retry shortly",
            headers={"Retry-After": str(retry_after)},
        )
