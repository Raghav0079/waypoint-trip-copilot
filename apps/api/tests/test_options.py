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
from waypoint_api.models import TripOptionRecord, TripRecord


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
        start=date(2027, 1, 10),
        end=date(2027, 1, 12),
        budget_total=Decimal("25000.0000"),
        currency="INR",
        pace="balanced",
        preferences=[],
        constraints=[],
        created_at=datetime(2027, 1, 1, tzinfo=UTC),
    )


def make_option(
    trip_id: uuid.UUID,
    option_id: uuid.UUID | None = None,
    label: str = "IndiGo 6E-204",
) -> TripOptionRecord:
    return TripOptionRecord(
        id=option_id or uuid.uuid4(),
        trip_id=trip_id,
        kind="flight",
        label=label,
        total_price=Decimal("8400.0000"),
        currency="INR",
        cancellation="partial",
        travel_minutes=115,
        location_note="DEL -> JAI direct",
        source_url="https://airline.example/flights/6e-204",
        checked_at=datetime(2027, 1, 2, 9, 30, tzinfo=UTC),
        origin="manual",
        created_at=datetime(2027, 1, 2, 9, 31, tzinfo=UTC),
    )


def option_payload() -> dict[str, object]:
    return {
        "kind": "flight",
        "label": "IndiGo 6E-204",
        "total_price": 8400,
        "currency": "INR",
        "cancellation": "partial",
        "travel_minutes": 115,
        "location_note": "DEL -> JAI direct",
        "source_url": "https://airline.example/flights/6e-204",
        "checked_at": "2027-01-02T09:30:00Z",
        "origin": "manual",
    }


@pytest.fixture
def mocked_session(application: FastAPI) -> AsyncIterator[AsyncMock]:
    session = AsyncMock(spec=AsyncSession)

    async def set_database_defaults(record: TripOptionRecord) -> None:
        record.id = uuid.uuid4()
        record.created_at = datetime(2027, 1, 2, 9, 31, tzinfo=UTC)

    session.refresh.side_effect = set_database_defaults

    async def override_session() -> AsyncIterator[AsyncMock]:
        yield session

    application.dependency_overrides[database_session] = override_session
    try:
        yield session
    finally:
        application.dependency_overrides.pop(database_session, None)


async def test_create_option_saves_and_returns_record(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)

    response = await client.post(f"/trips/{trip_id}/options", json=option_payload())

    assert response.status_code == 201
    body = response.json()
    assert body["trip_id"] == str(trip_id)
    assert body["label"] == "IndiGo 6E-204"
    assert body["total_price"] == 8400.0
    assert body["source_url"] == "https://airline.example/flights/6e-204"
    mocked_session.add.assert_called_once()
    mocked_session.commit.assert_awaited_once()


async def test_create_option_omits_none_optional_fields(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)
    payload = option_payload()
    payload.pop("travel_minutes")
    payload.pop("location_note")

    response = await client.post(f"/trips/{trip_id}/options", json=payload)

    assert response.status_code == 201
    body = response.json()
    assert "travel_minutes" not in body
    assert "location_note" not in body


async def test_create_option_rejects_missing_provenance(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    payload = option_payload()
    payload.pop("source_url")

    response = await client.post(f"/trips/{trip_id}/options", json=payload)

    assert response.status_code == 422


async def test_create_option_returns_404_when_trip_missing(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = None

    response = await client.post(f"/trips/{trip_id}/options", json=option_payload())

    assert response.status_code == 404


async def test_list_options_returns_trip_options(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)
    scalar_result = MagicMock()
    scalar_result.all.return_value = [make_option(trip_id)]
    mocked_session.scalars.return_value = scalar_result

    response = await client.get(f"/trips/{trip_id}/options")

    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert body[0]["label"] == "IndiGo 6E-204"
    assert body[0]["total_price"] == 8400.0


async def test_delete_option_removes_matching_option(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    option_id = uuid.uuid4()
    trip = make_trip(trip_id)
    option = make_option(trip_id, option_id=option_id)
    mocked_session.get.side_effect = [trip, option]

    response = await client.delete(f"/trips/{trip_id}/options/{option_id}")

    assert response.status_code == 204
    mocked_session.delete.assert_awaited_once_with(option)
    mocked_session.commit.assert_awaited_once()


async def test_delete_option_returns_404_when_option_belongs_to_other_trip(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    other_trip_id = uuid.uuid4()
    option_id = uuid.uuid4()
    mocked_session.get.side_effect = [
        make_trip(trip_id),
        make_option(other_trip_id, option_id=option_id),
    ]

    response = await client.delete(f"/trips/{trip_id}/options/{option_id}")

    assert response.status_code == 404
    mocked_session.delete.assert_not_called()


async def test_create_option_reports_database_write_failure(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)
    mocked_session.commit.side_effect = OperationalError(
        "INSERT INTO trip_options", {}, RuntimeError("connection refused")
    )

    response = await client.post(f"/trips/{trip_id}/options", json=option_payload())

    assert response.status_code == 503
    assert response.json() == {"detail": "trip option could not be saved"}


async def test_update_option_updates_fields_and_clears_nullable(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    option_id = uuid.uuid4()
    option = make_option(trip_id, option_id=option_id)
    mocked_session.get.side_effect = [make_trip(trip_id), option]
    mocked_session.refresh.side_effect = None

    response = await client.patch(
        f"/trips/{trip_id}/options/{option_id}",
        json={
            "total_price": 7900,
            "cancellation": "free",
            "travel_minutes": None,
            "location_note": None,
            "source_url": "https://airline.example/flights/6e-204-v2",
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["total_price"] == 7900.0
    assert body["cancellation"] == "free"
    assert "travel_minutes" not in body
    assert "location_note" not in body
    assert body["source_url"] == "https://airline.example/flights/6e-204-v2"
    mocked_session.commit.assert_awaited_once()


async def test_update_option_rejects_empty_and_null_required_fields(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    option_id = uuid.uuid4()

    empty_resp = await client.patch(f"/trips/{trip_id}/options/{option_id}", json={})
    null_resp = await client.patch(
        f"/trips/{trip_id}/options/{option_id}", json={"total_price": None}
    )

    assert empty_resp.status_code == 422
    assert null_resp.status_code == 422


async def test_update_option_returns_404_when_option_belongs_to_other_trip(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    other_trip_id = uuid.uuid4()
    option_id = uuid.uuid4()
    mocked_session.get.side_effect = [
        make_trip(trip_id),
        make_option(other_trip_id, option_id=option_id),
    ]

    response = await client.patch(
        f"/trips/{trip_id}/options/{option_id}",
        json={"total_price": 7500},
    )

    assert response.status_code == 404
    mocked_session.commit.assert_not_called()


async def test_update_option_reports_database_write_failure(
    client: AsyncClient, mocked_session: AsyncMock
) -> None:
    trip_id = uuid.uuid4()
    option_id = uuid.uuid4()
    mocked_session.get.side_effect = [
        make_trip(trip_id),
        make_option(trip_id, option_id=option_id),
    ]
    mocked_session.commit.side_effect = OperationalError(
        "UPDATE trip_options", {}, RuntimeError("connection refused")
    )

    response = await client.patch(
        f"/trips/{trip_id}/options/{option_id}",
        json={"total_price": 7500},
    )

    assert response.status_code == 503
    assert response.json() == {"detail": "trip option could not be updated"}
