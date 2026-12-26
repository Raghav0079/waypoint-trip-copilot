import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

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


def make_trip_record(trip_id: uuid.UUID | None = None, destination: str = "Jaipur") -> TripRecord:
    return TripRecord(
        id=trip_id or uuid.uuid4(),
        destination=destination,
        start=date(2027, 1, 10),
        end=date(2027, 1, 12),
        budget_total=Decimal("25000.0000"),
        currency="INR",
        pace="balanced",
        preferences=["local food"],
        constraints=["avoid overnight travel"],
        created_at=datetime(2027, 1, 1, tzinfo=UTC),
    )


async def test_create_trip_saves_and_returns_request(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    response = await client.post("/trips", json=trip_payload())

    assert response.status_code == 201
    body = response.json()
    assert body["destination"] == "Jaipur"
    assert body["currency"] == "INR"
    assert body["budget_total"] == 25000.0
    assert isinstance(body["budget_total"], (int, float))
    assert body["created_at"] == "2027-01-01T00:00:00Z"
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


async def test_list_trips_returns_saved_requests(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    first = make_trip_record(destination="Jaipur")
    second = make_trip_record(destination="Udaipur")
    scalar_result = MagicMock()
    scalar_result.all.return_value = [second, first]
    mocked_session.scalars.return_value = scalar_result

    response = await client.get("/trips")

    assert response.status_code == 200
    body = response.json()
    assert [item["destination"] for item in body] == ["Udaipur", "Jaipur"]
    assert body[0]["budget_total"] == 25000.0
    mocked_session.scalars.assert_awaited_once()


async def test_list_trips_reports_database_read_failure(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    mocked_session.scalars.side_effect = OperationalError(
        "SELECT * FROM trips", {}, RuntimeError("connection refused")
    )

    response = await client.get("/trips")

    assert response.status_code == 503
    assert response.json() == {"detail": "trip requests could not be loaded"}


async def test_get_trip_returns_saved_request(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip_record(trip_id=trip_id, destination="Kochi")

    response = await client.get(f"/trips/{trip_id}")

    assert response.status_code == 200
    body = response.json()
    assert body["id"] == str(trip_id)
    assert body["destination"] == "Kochi"
    assert body["budget_total"] == 25000.0
    mocked_session.get.assert_awaited_once_with(TripRecord, trip_id)


async def test_get_trip_returns_404_when_missing(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = None

    response = await client.get(f"/trips/{trip_id}")

    assert response.status_code == 404
    assert response.json() == {"detail": "trip not found"}


async def test_get_trip_rejects_invalid_uuid(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    response = await client.get("/trips/not-a-uuid")

    assert response.status_code == 422


async def test_get_trip_reports_database_read_failure(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.side_effect = OperationalError(
        "SELECT * FROM trips", {}, RuntimeError("connection refused")
    )

    response = await client.get(f"/trips/{trip_id}")

    assert response.status_code == 503
    assert response.json() == {"detail": "trip request could not be loaded"}


async def test_delete_trip_removes_record(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    record = make_trip_record(trip_id=trip_id)
    mocked_session.get.return_value = record

    response = await client.delete(f"/trips/{trip_id}")

    assert response.status_code == 204
    mocked_session.delete.assert_awaited_once_with(record)
    mocked_session.commit.assert_awaited_once()


async def test_update_trip_updates_fields(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    record = make_trip_record(trip_id=trip_id)
    mocked_session.get.return_value = record
    mocked_session.refresh.side_effect = None

    response = await client.patch(
        f"/trips/{trip_id}",
        json={"destination": "Udaipur", "budget_total": 32000, "pace": "relaxed"},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["destination"] == "Udaipur"
    assert body["budget_total"] == 32000.0
    assert body["pace"] == "relaxed"
    assert record.destination == "Udaipur"
    mocked_session.commit.assert_awaited_once()


async def test_update_trip_rejects_empty_patch(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()

    response = await client.patch(f"/trips/{trip_id}", json={})

    assert response.status_code == 422


async def test_update_trip_rejects_null_field(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()

    response = await client.patch(f"/trips/{trip_id}", json={"destination": None})

    assert response.status_code == 422


async def test_update_trip_rejects_end_before_existing_start(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip_record(trip_id=trip_id)

    response = await client.patch(f"/trips/{trip_id}", json={"end": "2027-01-10"})

    assert response.status_code == 422
    assert response.json() == {"detail": "end must be after start"}
    mocked_session.commit.assert_not_called()


async def test_update_trip_returns_404_when_missing(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = None

    response = await client.patch(f"/trips/{trip_id}", json={"pace": "packed"})

    assert response.status_code == 404


async def test_update_trip_reports_database_write_failure(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip_record(trip_id=trip_id)
    mocked_session.commit.side_effect = OperationalError(
        "UPDATE trips", {}, RuntimeError("connection refused")
    )

    response = await client.patch(f"/trips/{trip_id}", json={"pace": "packed"})

    assert response.status_code == 503
    assert response.json() == {"detail": "trip request could not be updated"}
