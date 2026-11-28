import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession

from waypoint_api.main import app, database_session
from waypoint_api.models import TripRecord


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


def trip_payload() -> dict[str, object]:
    return {
        "destination": "Jaipur",
        "start": "2027-01-10",
        "end": "2027-01-12",
        "budget_total": 25000,
        "pace": "balanced",
        "preferences": ["local food"],
        "constraints": ["avoid overnight travel"],
    }


@pytest.fixture
def mocked_session(application: FastAPI) -> AsyncIterator[AsyncMock]:
    session = AsyncMock(spec=AsyncSession)

    async def set_database_defaults(record: TripRecord) -> None:
        record.id = uuid.uuid4()
        record.created_at = datetime(2027, 1, 1, tzinfo=UTC)

    session.refresh.side_effect = set_database_defaults

    async def override_session() -> AsyncIterator[AsyncMock]:
        yield session

    application.dependency_overrides[database_session] = override_session
    try:
        yield session
    finally:
        application.dependency_overrides.pop(database_session, None)


async def test_create_trip_saves_and_returns_request(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    response = await client.post("/trips", json=trip_payload())

    assert response.status_code == 201
    assert response.json()["destination"] == "Jaipur"
    assert response.json()["currency"] == "INR"
    assert response.json()["created_at"] == "2027-01-01T00:00:00Z"
    mocked_session.add.assert_called_once()
    mocked_session.commit.assert_awaited_once()


async def test_create_trip_rejects_invalid_dates(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    payload = trip_payload()
    payload["end"] = "2027-01-09"

    response = await client.post("/trips", json=payload)

    assert response.status_code == 422


async def test_create_trip_rejects_string_budget(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    payload = trip_payload()
    payload["budget_total"] = "25000"

    response = await client.post("/trips", json=payload)

    assert response.status_code == 422


async def test_create_trip_reports_database_unavailable(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)

    response = await client.post("/trips", json=trip_payload())

    assert response.status_code == 503


async def test_create_trip_reports_database_write_failure(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    mocked_session.commit.side_effect = OperationalError(
        "INSERT INTO trips", {}, RuntimeError("connection refused")
    )

    response = await client.post("/trips", json=trip_payload())

    assert response.status_code == 503
    assert response.json() == {"detail": "trip request could not be saved"}
