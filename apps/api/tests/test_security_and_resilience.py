import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from waypoint_api.main import app, database_session
from waypoint_api.models import ItineraryDraftRecord, TripRecord
from waypoint_api.providers import clear_provider_caches
from waypoint_api.security import rate_limiter


@pytest.fixture(autouse=True)
def reset_runtime_state() -> AsyncIterator[None]:
    rate_limiter.clear()
    clear_provider_caches()
    yield
    rate_limiter.clear()
    clear_provider_caches()


@pytest.fixture
async def client() -> AsyncIterator[AsyncClient]:
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
    ) as test_client:
        yield test_client


@pytest.fixture
def application() -> FastAPI:
    return app


@pytest.fixture
def mocked_session(application: FastAPI) -> AsyncIterator[AsyncMock]:
    session = AsyncMock(spec=AsyncSession)

    async def set_database_defaults(record: ItineraryDraftRecord) -> None:
        record.id = uuid.uuid4()
        record.created_at = datetime(2027, 1, 3, 10, 0, tzinfo=UTC)

    session.refresh.side_effect = set_database_defaults

    async def override_session() -> AsyncIterator[AsyncMock]:
        yield session

    application.dependency_overrides[database_session] = override_session
    try:
        yield session
    finally:
        application.dependency_overrides.pop(database_session, None)


def make_trip(trip_id: uuid.UUID | None = None) -> TripRecord:
    return TripRecord(
        id=trip_id or uuid.uuid4(),
        destination="Jaipur",
        start=date(2027, 2, 10),
        end=date(2027, 2, 12),
        budget_total=Decimal("25000.0000"),
        currency="INR",
        pace="balanced",
        preferences=["forts"],
        constraints=[],
        created_at=datetime(2027, 1, 1, tzinfo=UTC),
    )


def make_draft(trip_id: uuid.UUID) -> ItineraryDraftRecord:
    return ItineraryDraftRecord(
        id=uuid.uuid4(),
        trip_id=trip_id,
        selected_option_ids=[],
        days=[{"day": 1, "plan": ["Visit Amber Fort."], "assumptions": []}],
        tradeoff_summary="Baseline summary.",
        generator="fallback",
        model=None,
        created_at=datetime(2027, 1, 2, tzinfo=UTC),
    )


async def test_internal_token_protects_api_and_exempts_healthz(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("WAYPOINT_INTERNAL_TOKEN", "super-secret-token")
    scalar_result = MagicMock()
    scalar_result.all.return_value = []
    mocked_session.scalars.return_value = scalar_result

    health_resp = await client.get("/healthz")
    assert health_resp.status_code == 200
    assert health_resp.headers["X-Content-Type-Options"] == "nosniff"
    assert health_resp.headers["X-Frame-Options"] == "DENY"
    assert health_resp.headers["X-Request-ID"]

    missing_resp = await client.get("/trips")
    assert missing_resp.status_code == 401

    wrong_resp = await client.get("/trips", headers={"X-Waypoint-Token": "wrong"})
    assert wrong_resp.status_code == 401

    ok_resp = await client.get("/trips", headers={"X-Waypoint-Token": "super-secret-token"})
    assert ok_resp.status_code == 200


async def test_rate_limiter_returns_429_with_retry_after(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("WAYPOINT_RATE_LIMIT_PER_MINUTE", "1")
    monkeypatch.delenv("AMADEUS_CLIENT_ID", raising=False)
    monkeypatch.delenv("AMADEUS_CLIENT_SECRET", raising=False)
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)

    first = await client.post(
        f"/trips/{trip_id}/options/search",
        json={"kind": "flight", "origin_code": "DEL", "destination_code": "JAI"},
    )
    second = await client.post(
        f"/trips/{trip_id}/options/search",
        json={"kind": "flight", "origin_code": "DEL", "destination_code": "JAI"},
    )

    assert first.status_code == 200
    assert second.status_code == 429
    assert int(second.headers["Retry-After"]) >= 1


async def test_drafter_retries_transient_503_and_succeeds(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-test-key")
    monkeypatch.delenv("NVIDIA_NIM_FALLBACK_ON_ERROR", raising=False)
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)

    attempts = 0
    original_post = httpx.AsyncClient.post

    async def flaky_post(
        self: httpx.AsyncClient,
        url: httpx.URL | str,
        **kwargs: object,
    ) -> httpx.Response:
        nonlocal attempts
        url_str = str(url)
        if not url_str.startswith("https://integrate.api.nvidia.com"):
            return await original_post(self, url, **kwargs)  # type: ignore[arg-type]
        attempts += 1
        if attempts == 1:
            return httpx.Response(503, request=httpx.Request("POST", url_str))
        return httpx.Response(
            200,
            request=httpx.Request("POST", url_str),
            json={
                "choices": [
                    {
                        "message": {
                            "content": (
                                '{"tradeoff_summary": "Recovered after retry.",'
                                '"days": [{"day": 1, "plan": ["Explore Jaipur."],'
                                '"assumptions": []}]}'
                            )
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", flaky_post)

    response = await client.post(f"/trips/{trip_id}/itineraries", json={})

    assert response.status_code == 201
    assert attempts == 2
    assert response.json()["generator"] == "nvidia_nim"


async def test_drafter_falls_back_on_error_when_enabled(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-test-key")
    monkeypatch.setenv("NVIDIA_NIM_FALLBACK_ON_ERROR", "true")
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)

    original_post = httpx.AsyncClient.post

    async def failing_post(
        self: httpx.AsyncClient,
        url: httpx.URL | str,
        **kwargs: object,
    ) -> httpx.Response:
        url_str = str(url)
        if not url_str.startswith("https://integrate.api.nvidia.com"):
            return await original_post(self, url, **kwargs)  # type: ignore[arg-type]
        return httpx.Response(500, request=httpx.Request("POST", url_str))

    monkeypatch.setattr(httpx.AsyncClient, "post", failing_post)

    response = await client.post(f"/trips/{trip_id}/itineraries", json={})

    assert response.status_code == 201
    assert response.json()["generator"] == "fallback"


async def test_create_itinerary_refines_from_parent_draft(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    trip_id = uuid.uuid4()
    parent = make_draft(trip_id)
    mocked_session.get.side_effect = [make_trip(trip_id), parent]

    response = await client.post(
        f"/trips/{trip_id}/itineraries",
        json={"parent_draft_id": str(parent.id), "notes": "Lighter afternoon"},
    )

    assert response.status_code == 201
    day1_plan = response.json()["days"][0]["plan"]
    assert any(str(parent.id)[:8] in line for line in day1_plan)


async def test_create_itinerary_rejects_parent_draft_from_other_trip(
    client: AsyncClient,
    mocked_session: AsyncMock,
) -> None:
    trip_id = uuid.uuid4()
    other_trip_id = uuid.uuid4()
    parent = make_draft(other_trip_id)
    mocked_session.get.side_effect = [make_trip(trip_id), parent]

    response = await client.post(
        f"/trips/{trip_id}/itineraries",
        json={"parent_draft_id": str(parent.id)},
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "parent_draft_id must belong to this trip"}


async def test_amadeus_caches_oauth_token_and_search_results(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("AMADEUS_CLIENT_ID", "cache-client")
    monkeypatch.setenv("AMADEUS_CLIENT_SECRET", "cache-secret")
    monkeypatch.setenv("WAYPOINT_RATE_LIMIT_PER_MINUTE", "20")
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)

    token_calls = 0
    flight_calls = 0
    original_post = httpx.AsyncClient.post
    original_get = httpx.AsyncClient.get

    async def fake_post(
        self: httpx.AsyncClient,
        url: httpx.URL | str,
        **kwargs: object,
    ) -> httpx.Response:
        nonlocal token_calls
        url_str = str(url)
        if not url_str.startswith("https://test.api.amadeus.com"):
            return await original_post(self, url, **kwargs)  # type: ignore[arg-type]
        token_calls += 1
        return httpx.Response(
            200,
            request=httpx.Request("POST", url_str),
            json={"access_token": "cached-token", "expires_in": 1799},
        )

    async def fake_get(
        self: httpx.AsyncClient,
        url: httpx.URL | str,
        **kwargs: object,
    ) -> httpx.Response:
        nonlocal flight_calls
        url_str = str(url)
        if not url_str.startswith("https://test.api.amadeus.com"):
            return await original_get(self, url, **kwargs)  # type: ignore[arg-type]
        flight_calls += 1
        return httpx.Response(
            200,
            request=httpx.Request("GET", url_str),
            json={
                "data": [
                    {
                        "price": {"total": "6500.00", "currency": "INR"},
                        "itineraries": [
                            {
                                "duration": "PT1H30M",
                                "segments": [{"carrierCode": "6E", "number": "204"}],
                            }
                        ],
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)

    payload = {
        "kind": "flight",
        "origin_code": "DEL",
        "destination_code": "JAI",
        "max_results": 3,
    }
    first = await client.post(f"/trips/{trip_id}/options/search", json=payload)
    second = await client.post(f"/trips/{trip_id}/options/search", json=payload)
    third = await client.post(
        f"/trips/{trip_id}/options/search",
        json={**payload, "origin_code": "BOM"},
    )

    assert first.status_code == 200
    assert second.status_code == 200
    assert third.status_code == 200
    assert first.json() == second.json()
    assert token_calls == 1
    assert flight_calls == 2
