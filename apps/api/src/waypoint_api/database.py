import os
from collections.abc import AsyncIterator
from functools import lru_cache
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.ext.asyncio.engine import AsyncEngine


class DatabaseNotConfiguredError(RuntimeError):
    pass


def normalize_database_url(raw_url: str) -> str:
    """Normalize PostgreSQL URLs from Render, Neon, or Supabase for SQLAlchemy asyncpg."""
    parts = urlsplit(raw_url.strip())
    scheme = parts.scheme
    if scheme in {"postgres", "postgresql"}:
        scheme = "postgresql+asyncpg"

    query_items = []
    has_ssl = False
    ssl_value: str | None = None
    for key, value in parse_qsl(parts.query, keep_blank_values=True):
        if key == "ssl":
            has_ssl = True
            query_items.append((key, value))
        elif key == "sslmode":
            if value and value != "disable":
                ssl_value = value
        elif key == "channel_binding":
            # asyncpg rejects libpq's channel_binding parameter in connect kwargs
            continue
        else:
            query_items.append((key, value))

    if ssl_value is not None and not has_ssl:
        query_items.append(("ssl", ssl_value))

    return urlunsplit((scheme, parts.netloc, parts.path, urlencode(query_items), parts.fragment))


def get_database_url() -> str:
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise DatabaseNotConfiguredError("DATABASE_URL is not configured")
    return normalize_database_url(database_url)


@lru_cache(maxsize=1)
def get_engine(database_url: str) -> AsyncEngine:
    return create_async_engine(database_url, pool_pre_ping=True)


@lru_cache(maxsize=1)
def get_session_factory(database_url: str) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(get_engine(database_url), expire_on_commit=False)


async def get_database_session() -> AsyncIterator[AsyncSession]:
    session_factory = get_session_factory(get_database_url())
    async with session_factory() as session:
        yield session


async def check_database() -> None:
    async with get_engine(get_database_url()).connect() as connection:
        await connection.execute(text("SELECT 1"))


async def close_database() -> None:
    database_url = os.getenv("DATABASE_URL")
    if database_url:
        await get_engine(normalize_database_url(database_url)).dispose()
    get_session_factory.cache_clear()
    get_engine.cache_clear()
