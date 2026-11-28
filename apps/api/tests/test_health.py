from collections.abc import AsyncIterator

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.exc import OperationalError

from waypoint_api import main
from waypoint_api.database import DatabaseNotConfiguredError


@pytest.fixture
async def client() -> AsyncIterator[AsyncClient]:
    async with AsyncClient(
        transport=ASGITransport(app=main.app),
        base_url="http://test",
    ) as test_client:
        yield test_client


async def test_healthz_reports_process_health(client: AsyncClient) -> None:
    response = await client.get("/healthz")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


async def test_readyz_reports_ready_when_database_is_available(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def database_available() -> None:
        return None

    monkeypatch.setattr(main, "check_database", database_available)

    response = await client.get("/readyz")

    assert response.status_code == 200
    assert response.json() == {"status": "ready"}


async def test_readyz_reports_unavailable_when_database_is_missing(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def database_missing() -> None:
        raise DatabaseNotConfiguredError("DATABASE_URL is not configured")

    monkeypatch.setattr(main, "check_database", database_missing)

    response = await client.get("/readyz")

    assert response.status_code == 503
    assert response.json() == {"detail": "database unavailable"}


async def test_readyz_reports_unavailable_when_database_is_unreachable(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def database_unreachable() -> None:
        raise OperationalError("SELECT 1", {}, RuntimeError("connection refused"))

    monkeypatch.setattr(main, "check_database", database_unreachable)

    response = await client.get("/readyz")

    assert response.status_code == 503
    assert response.json() == {"detail": "database unavailable"}
