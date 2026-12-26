import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from decimal import Decimal
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from waypoint_api.main import app, database_session
from waypoint_api.models import TripRecord
from waypoint_api.providers import clear_provider_caches
from waypoint_api.security import rate_limiter


@pytest.fixture(autouse=True)
def reset_caches_and_limits() -> AsyncIterator[None]:
    clear_provider_caches()
    rate_limiter.clear()
    yield
    clear_provider_caches()
    rate_limiter.clear()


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


def make_trip(trip_id: uuid.UUID | None = None) -> TripRecord:
    return TripRecord(
        id=trip_id or uuid.uuid4(),
        destination="Jaipur",
        start=date(2027, 2, 10),
        end=date(2027, 2, 12),
        budget_total=Decimal("25000.0000"),
        currency="INR",
        pace="balanced",
        preferences=[],
        constraints=[],
        created_at=datetime(2027, 1, 1, tzinfo=UTC),
    )


@pytest.fixture
def mocked_session(application: FastAPI) -> AsyncIterator[AsyncMock]:
    session = AsyncMock(spec=AsyncSession)

    async def override_session() -> AsyncIterator[AsyncMock]:
        yield session

    application.dependency_overrides[database_session] = override_session
    try:
        yield session
    finally:
        application.dependency_overrides.pop(database_session, None)


async def test_search_options_uses_sandbox_when_amadeus_unconfigured(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("AMADEUS_CLIENT_ID", raising=False)
    monkeypatch.delenv("AMADEUS_CLIENT_SECRET", raising=False)
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)

    response = await client.post(
        f"/trips/{trip_id}/options/search",
        json={
            "kind": "flight",
            "origin_code": "del",
            "destination_code": "jai",
            "max_results": 2,
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["provider"] == "sandbox"
    assert body["is_live"] is False
    assert len(body["options"]) == 2
    assert body["options"][0]["origin"] == "api"
    assert "DEL -> JAI" in body["options"][0]["label"]


async def test_search_options_uses_amadeus_when_configured(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("AMADEUS_CLIENT_ID", "test-client")
    monkeypatch.setenv("AMADEUS_CLIENT_SECRET", "test-secret")
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)

    original_post = httpx.AsyncClient.post
    original_get = httpx.AsyncClient.get

    async def fake_post(
        self: httpx.AsyncClient,
        url: httpx.URL | str,
        **kwargs: object,
    ) -> httpx.Response:
        url_str = str(url)
        if not url_str.startswith("https://test.api.amadeus.com"):
            return await original_post(self, url, **kwargs)  # type: ignore[arg-type]
        return httpx.Response(
            200,
            request=httpx.Request("POST", url_str),
            json={"access_token": "amadeus-token"},
        )

    async def fake_get(
        self: httpx.AsyncClient,
        url: httpx.URL | str,
        **kwargs: object,
    ) -> httpx.Response:
        url_str = str(url)
        if not url_str.startswith("https://test.api.amadeus.com"):
            return await original_get(self, url, **kwargs)  # type: ignore[arg-type]
        return httpx.Response(
            200,
            request=httpx.Request("GET", url_str),
            json={
                "data": [
                    {
                        "price": {"total": "8400.50", "currency": "INR"},
                        "itineraries": [
                            {
                                "duration": "PT1H5M",
                                "segments": [{"carrierCode": "6E", "number": "204"}],
                            }
                        ],
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)

    response = await client.post(
        f"/trips/{trip_id}/options/search",
        json={"kind": "flight", "origin_code": "DEL", "destination_code": "JAI"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["provider"] == "amadeus"
    assert body["is_live"] is True
    assert len(body["options"]) == 1
    assert body["options"][0]["label"] == "6E 204 (DEL -> JAI)"
    assert body["options"][0]["total_price"] == 8400.5
    assert body["options"][0]["travel_minutes"] == 65
    assert body["options"][0]["origin"] == "api"


async def test_search_options_requires_iata_codes_for_amadeus_flights(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("AMADEUS_CLIENT_ID", "test-client")
    monkeypatch.setenv("AMADEUS_CLIENT_SECRET", "test-secret")
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)

    original_post = httpx.AsyncClient.post

    async def fake_post(
        self: httpx.AsyncClient,
        url: httpx.URL | str,
        **kwargs: object,
    ) -> httpx.Response:
        url_str = str(url)
        if not url_str.startswith("https://test.api.amadeus.com"):
            return await original_post(self, url, **kwargs)  # type: ignore[arg-type]
        return httpx.Response(
            200,
            request=httpx.Request("POST", url_str),
            json={"access_token": "amadeus-token"},
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)

    response = await client.post(
        f"/trips/{trip_id}/options/search",
        json={"kind": "flight"},
    )

    assert response.status_code == 422


async def test_search_options_returns_503_when_amadeus_fails(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("AMADEUS_CLIENT_ID", "test-client")
    monkeypatch.setenv("AMADEUS_CLIENT_SECRET", "test-secret")
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)

    original_post = httpx.AsyncClient.post

    async def failing_post(
        self: httpx.AsyncClient,
        url: httpx.URL | str,
        **kwargs: object,
    ) -> httpx.Response:
        url_str = str(url)
        if not url_str.startswith("https://test.api.amadeus.com"):
            return await original_post(self, url, **kwargs)  # type: ignore[arg-type]
        raise httpx.ConnectError("upstream down", request=httpx.Request("POST", url_str))

    monkeypatch.setattr(httpx.AsyncClient, "post", failing_post)

    response = await client.post(
        f"/trips/{trip_id}/options/search",
        json={"kind": "flight", "origin_code": "DEL", "destination_code": "JAI"},
    )

    assert response.status_code == 503
    assert response.json() == {"detail": "option search failed"}
