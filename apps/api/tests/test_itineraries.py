import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession

from waypoint_api.main import app, database_session
from waypoint_api.models import ItineraryDraftRecord, TripOptionRecord, TripRecord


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
        preferences=["local food", "forts"],
        constraints=["avoid overnight travel"],
        created_at=datetime(2027, 1, 1, tzinfo=UTC),
    )


def make_option(trip_id: uuid.UUID, option_id: uuid.UUID | None = None) -> TripOptionRecord:
    return TripOptionRecord(
        id=option_id or uuid.uuid4(),
        trip_id=trip_id,
        kind="flight",
        label="IndiGo 6E-204",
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


def make_draft(
    trip_id: uuid.UUID,
    selected_option_ids: list[str] | None = None,
) -> ItineraryDraftRecord:
    return ItineraryDraftRecord(
        id=uuid.uuid4(),
        trip_id=trip_id,
        selected_option_ids=selected_option_ids or [],
        days=[
            {
                "day": 1,
                "plan": ["Arrive in Jaipur and explore the Old City."],
                "assumptions": [
                    {
                        "label": "Local transit",
                        "detail": "Assumes 30 minute cab transfer from airport.",
                    }
                ],
            }
        ],
        tradeoff_summary="Selected options leave INR 16,600.00 remaining.",
        generator="nvidia_nim",
        model="nvidia/nemotron-3.5-lightning-30b-a3b",
        created_at=datetime(2027, 1, 3, 10, 0, tzinfo=UTC),
    )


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


async def test_create_itinerary_uses_fallback_when_nvidia_key_unset(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    trip_id = uuid.uuid4()
    option_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)
    scalar_result = MagicMock()
    scalar_result.all.return_value = [make_option(trip_id, option_id=option_id)]
    mocked_session.scalars.return_value = scalar_result

    response = await client.post(
        f"/trips/{trip_id}/itineraries",
        json={
            "selected_option_ids": [str(option_id)],
            "notes": "Focus on morning heritage walks",
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["trip_id"] == str(trip_id)
    assert body["selected_option_ids"] == [str(option_id)]
    assert body["generator"] == "fallback"
    assert "model" not in body
    assert [day["day"] for day in body["days"]] == [1, 2, 3]
    assert "INR 16,600.00" in body["tradeoff_summary"]
    mocked_session.add.assert_called_once()
    mocked_session.commit.assert_awaited_once()


async def test_create_itinerary_calls_nvidia_nim_when_configured(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-test-key")
    monkeypatch.setenv("NVIDIA_NIM_MODEL", "nvidia/nemotron-3.5-lightning-30b-a3b")
    trip_id = uuid.uuid4()
    option_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)
    scalar_result = MagicMock()
    scalar_result.all.return_value = [make_option(trip_id, option_id=option_id)]
    mocked_session.scalars.return_value = scalar_result

    captured: dict[str, object] = {}
    original_post = httpx.AsyncClient.post

    async def fake_post(
        self: httpx.AsyncClient,
        url: httpx.URL | str,
        **kwargs: object,
    ) -> httpx.Response:
        url_str = str(url)
        if not url_str.startswith("https://integrate.api.nvidia.com"):
            return await original_post(self, url, **kwargs)  # type: ignore[arg-type]
        captured["url"] = url_str
        captured["headers"] = kwargs.get("headers")
        captured["json"] = kwargs.get("json")
        return httpx.Response(
            200,
            request=httpx.Request("POST", url_str),
            json={
                "choices": [
                    {
                        "message": {
                            "content": (
                                "```json\n"
                                '{"tradeoff_summary": "Balanced draft with INR 16,600.00 left.",'
                                '"days": [{"day": 1, "plan": ["Fly in on IndiGo 6E-204."],'
                                '"assumptions": [{"label": "Check-in",'
                                '"detail": "Assumes afternoon hotel check-in."}]}]}\n'
                                "```"
                            )
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)

    response = await client.post(
        f"/trips/{trip_id}/itineraries",
        json={"selected_option_ids": [str(option_id)]},
    )

    assert response.status_code == 201
    body = response.json()
    assert body["generator"] == "nvidia_nim"
    assert body["model"] == "nvidia/nemotron-3.5-lightning-30b-a3b"
    assert body["days"][0]["plan"] == ["Fly in on IndiGo 6E-204."]
    assert captured["url"] == "https://integrate.api.nvidia.com/v1/chat/completions"
    assert captured["headers"] == {
        "Authorization": "Bearer nvapi-test-key",
        "Content-Type": "application/json",
    }


async def test_create_itinerary_rejects_options_not_owned_by_trip(
    client: AsyncClient,
    mocked_session: AsyncMock,
) -> None:
    trip_id = uuid.uuid4()
    missing_option_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)
    scalar_result = MagicMock()
    scalar_result.all.return_value = []
    mocked_session.scalars.return_value = scalar_result

    response = await client.post(
        f"/trips/{trip_id}/itineraries",
        json={"selected_option_ids": [str(missing_option_id)]},
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "selected_option_ids must belong to this trip"}


async def test_create_itinerary_returns_503_when_nvidia_nim_fails(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-test-key")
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
        raise httpx.ConnectError("upstream down", request=httpx.Request("POST", url_str))

    monkeypatch.setattr(httpx.AsyncClient, "post", failing_post)

    response = await client.post(f"/trips/{trip_id}/itineraries", json={})

    assert response.status_code == 503
    assert response.json() == {"detail": "itinerary could not be drafted"}


async def test_create_itinerary_returns_503_when_nvidia_returns_invalid_json(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("NVIDIA_API_KEY", "nvapi-test-key")
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)

    original_post = httpx.AsyncClient.post

    async def invalid_post(
        self: httpx.AsyncClient,
        url: httpx.URL | str,
        **kwargs: object,
    ) -> httpx.Response:
        url_str = str(url)
        if not url_str.startswith("https://integrate.api.nvidia.com"):
            return await original_post(self, url, **kwargs)  # type: ignore[arg-type]
        return httpx.Response(
            200,
            request=httpx.Request("POST", url_str),
            json={"choices": [{"message": {"content": "not valid json"}}]},
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", invalid_post)

    response = await client.post(f"/trips/{trip_id}/itineraries", json={})

    assert response.status_code == 503
    assert response.json() == {"detail": "itinerary could not be drafted"}


async def test_create_itinerary_returns_404_when_trip_missing(
    client: AsyncClient,
    mocked_session: AsyncMock,
) -> None:
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = None

    response = await client.post(f"/trips/{trip_id}/itineraries", json={})

    assert response.status_code == 404


async def test_create_itinerary_reports_database_write_failure(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    trip_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)
    mocked_session.commit.side_effect = OperationalError(
        "INSERT INTO itinerary_drafts", {}, RuntimeError("connection refused")
    )

    response = await client.post(f"/trips/{trip_id}/itineraries", json={})

    assert response.status_code == 503
    assert response.json() == {"detail": "itinerary draft could not be saved"}


async def test_list_itineraries_returns_saved_drafts(
    client: AsyncClient,
    mocked_session: AsyncMock,
) -> None:
    trip_id = uuid.uuid4()
    option_id = uuid.uuid4()
    mocked_session.get.return_value = make_trip(trip_id)
    scalar_result = MagicMock()
    scalar_result.all.return_value = [
        make_draft(trip_id, selected_option_ids=[str(option_id)]),
    ]
    mocked_session.scalars.return_value = scalar_result

    response = await client.get(f"/trips/{trip_id}/itineraries")

    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert body[0]["selected_option_ids"] == [str(option_id)]
    assert body[0]["generator"] == "nvidia_nim"
    assert body[0]["days"][0]["day"] == 1


async def test_delete_itinerary_removes_matching_draft(
    client: AsyncClient,
    mocked_session: AsyncMock,
) -> None:
    trip_id = uuid.uuid4()
    draft = make_draft(trip_id)
    mocked_session.get.side_effect = [make_trip(trip_id), draft]

    response = await client.delete(f"/trips/{trip_id}/itineraries/{draft.id}")

    assert response.status_code == 204
    mocked_session.delete.assert_awaited_once_with(draft)
    mocked_session.commit.assert_awaited_once()


async def test_delete_itinerary_returns_404_when_draft_belongs_to_other_trip(
    client: AsyncClient,
    mocked_session: AsyncMock,
) -> None:
    trip_id = uuid.uuid4()
    other_trip_id = uuid.uuid4()
    draft = make_draft(other_trip_id)
    mocked_session.get.side_effect = [make_trip(trip_id), draft]

    response = await client.delete(f"/trips/{trip_id}/itineraries/{draft.id}")

    assert response.status_code == 404
    mocked_session.delete.assert_not_called()


async def test_create_itinerary_lists_unconverted_currency_subtotals(
    client: AsyncClient,
    mocked_session: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    trip_id = uuid.uuid4()
    inr_opt = make_option(trip_id)
    usd_opt = TripOptionRecord(
        id=uuid.uuid4(),
        trip_id=trip_id,
        kind="lodging",
        label="Hotel USD",
        total_price=Decimal("120.5000"),
        currency="USD",
        cancellation="free",
        travel_minutes=None,
        location_note=None,
        source_url="https://hotel.example/usd",
        checked_at=datetime(2027, 1, 2, 9, 30, tzinfo=UTC),
        origin="manual",
        created_at=datetime(2027, 1, 2, 9, 31, tzinfo=UTC),
    )
    mocked_session.get.return_value = make_trip(trip_id)
    scalar_result = MagicMock()
    scalar_result.all.return_value = [inr_opt, usd_opt]
    mocked_session.scalars.return_value = scalar_result

    response = await client.post(
        f"/trips/{trip_id}/itineraries",
        json={"selected_option_ids": [str(inr_opt.id), str(usd_opt.id)]},
    )

    assert response.status_code == 201
    summary = response.json()["tradeoff_summary"]
    assert "INR 16,600.00" in summary
    assert "Unconverted options in other currencies" in summary
    assert "USD 120.50" in summary
