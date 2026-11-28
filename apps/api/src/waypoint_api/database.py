import os
from collections.abc import AsyncIterator
from functools import lru_cache

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.ext.asyncio.engine import AsyncEngine


class DatabaseNotConfiguredError(RuntimeError):
    pass


def get_database_url() -> str:
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise DatabaseNotConfiguredError("DATABASE_URL is not configured")
    return database_url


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
        await get_engine(database_url).dispose()
    get_session_factory.cache_clear()
    get_engine.cache_clear()
