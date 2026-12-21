import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException, Query
from sqlalchemy import select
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


@app.get("/trips", response_model=list[TripResponse])
async def list_trips(
    session: Annotated[AsyncSession, Depends(database_session)],
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> list[TripResponse]:
    statement = select(TripRecord).order_by(TripRecord.created_at.desc()).limit(limit)
    try:
        result = await session.scalars(statement)
        records = result.all()
    except SQLAlchemyError as exc:
        logger.exception("Failed to list trip requests")
        raise HTTPException(status_code=503, detail="trip requests could not be loaded") from exc

    return [TripResponse.model_validate(record) for record in records]


@app.get("/trips/{trip_id}", response_model=TripResponse)
async def get_trip(
    trip_id: UUID,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> TripResponse:
    try:
        record = await session.get(TripRecord, trip_id)
    except SQLAlchemyError as exc:
        logger.exception("Failed to load trip request %s", trip_id)
        raise HTTPException(status_code=503, detail="trip request could not be loaded") from exc

    if record is None:
        raise HTTPException(status_code=404, detail="trip not found")

    return TripResponse.model_validate(record)
