import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from waypoint_api.database import (
    DatabaseNotConfiguredError,
    check_database,
    close_database,
    get_database_session,
)
from waypoint_api.models import TripRecord
from waypoint_api.schemas import TripRequest, TripResponse

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    try:
        yield
    finally:
        await close_database()


app = FastAPI(title="Waypoint API", version="0.1.0", lifespan=lifespan)


async def database_session() -> AsyncIterator[AsyncSession]:
    try:
        async for session in get_database_session():
            yield session
    except DatabaseNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail="database unavailable") from exc


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/readyz")
async def readyz() -> dict[str, str]:
    try:
        await check_database()
    except (DatabaseNotConfiguredError, SQLAlchemyError) as exc:
        raise HTTPException(status_code=503, detail="database unavailable") from exc
    return {"status": "ready"}


@app.post("/trips", response_model=TripResponse, status_code=201)
async def create_trip(
    trip: TripRequest,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> TripResponse:
    record = TripRecord(**trip.model_dump())
    try:
        session.add(record)
        await session.commit()
        await session.refresh(record)
    except SQLAlchemyError as exc:
        await session.rollback()
        logger.exception("Failed to persist trip request")
        raise HTTPException(status_code=503, detail="trip request could not be saved") from exc

    return TripResponse.model_validate(record)
