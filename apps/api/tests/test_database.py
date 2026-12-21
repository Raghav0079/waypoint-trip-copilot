import pytest

from waypoint_api.database import get_database_url, normalize_database_url


def test_normalize_database_url_converts_postgres_schemes() -> None:
    assert (
        normalize_database_url("postgres://user:pass@db.example:5432/waypoint")
        == "postgresql+asyncpg://user:pass@db.example:5432/waypoint"
    )
    assert (
        normalize_database_url("postgresql://user:pass@db.example:5432/waypoint")
        == "postgresql+asyncpg://user:pass@db.example:5432/waypoint"
    )


def test_normalize_database_url_maps_sslmode_for_asyncpg() -> None:
    assert (
        normalize_database_url(
            "postgresql://user:pass@ep-demo.neon.tech/neondb?sslmode=require&channel_binding=require"
        )
        == "postgresql+asyncpg://user:pass@ep-demo.neon.tech/neondb?ssl=require"
    )


def test_normalize_database_url_preserves_cloudsql_unix_socket() -> None:
    url = "postgresql+asyncpg://waypoint:pw@/waypoint?host=%2Fcloudsql%2Fproj%3Areg%3Ainst"
    assert normalize_database_url(url) == url


def test_get_database_url_normalizes_env_var(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgres://u:p@host/db?sslmode=require")
    assert get_database_url() == "postgresql+asyncpg://u:p@host/db?ssl=require"
