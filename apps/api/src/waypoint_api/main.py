import json
import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from waypoint_api.database import (
    DatabaseNotConfiguredError,
    check_database,
    close_database,
    get_database_session,
)
from waypoint_api.drafter import ItineraryDraftingError, draft_itinerary
from waypoint_api.models import ItineraryDraftRecord, TripOptionRecord, TripRecord
from waypoint_api.providers import (
    ProviderSearchError,
    ProviderValidationError,
    get_option_provider,
)
from waypoint_api.schemas import (
    ItineraryDraftRequest,
    ItineraryDraftResponse,
    Option,
    OptionResponse,
    OptionSearchRequest,
    OptionSearchResponse,
    OptionUpdate,
    TripRequest,
    TripResponse,
    TripUpdate,
)
from waypoint_api.security import (
    INTERNAL_TOKEN_HEADER,
    enforce_rate_limit,
    get_internal_token,
    is_internal_token_valid,
)

logger = logging.getLogger(__name__)
_PUBLIC_PATHS = frozenset({"/healthz", "/readyz"})


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    try:
        yield
    finally:
        await close_database()


app = FastAPI(title="Waypoint API", version="0.1.0", lifespan=lifespan)


@app.middleware("http")
async def security_and_logging_middleware(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    request_id = request.headers.get("x-request-id", "").strip() or str(uuid4())
    started = time.monotonic()

    expected_token = get_internal_token()
    if (
        expected_token
        and request.url.path not in _PUBLIC_PATHS
        and not is_internal_token_valid(request.headers.get(INTERNAL_TOKEN_HEADER), expected_token)
    ):
        response: Response = JSONResponse(status_code=401, content={"detail": "unauthorized"})
    else:
        response = await call_next(request)

    duration_ms = round((time.monotonic() - started) * 1000, 1)
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"

    logger.info(
        json.dumps(
            {
                "event": "http_request",
                "request_id": request_id,
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "duration_ms": duration_ms,
            }
        )
    )
    return response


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


async def _load_trip(trip_id: UUID, session: AsyncSession) -> TripRecord:
    try:
        record = await session.get(TripRecord, trip_id)
    except SQLAlchemyError as exc:
        logger.exception("Failed to load trip request %s", trip_id)
        raise HTTPException(status_code=503, detail="trip request could not be loaded") from exc

    if record is None:
        raise HTTPException(status_code=404, detail="trip not found")
    return record


@app.get("/trips/{trip_id}", response_model=TripResponse)
async def get_trip(
    trip_id: UUID,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> TripResponse:
    record = await _load_trip(trip_id, session)
    return TripResponse.model_validate(record)


@app.patch("/trips/{trip_id}", response_model=TripResponse)
async def update_trip(
    trip_id: UUID,
    patch: TripUpdate,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> TripResponse:
    record = await _load_trip(trip_id, session)
    updates = patch.model_dump(exclude_unset=True)
    effective_start = updates.get("start", record.start)
    effective_end = updates.get("end", record.end)
    if effective_end <= effective_start:
        raise HTTPException(status_code=422, detail="end must be after start")

    for field_name, value in updates.items():
        setattr(record, field_name, value)

    try:
        await session.commit()
        await session.refresh(record)
    except SQLAlchemyError as exc:
        await session.rollback()
        logger.exception("Failed to update trip request %s", trip_id)
        raise HTTPException(status_code=503, detail="trip request could not be updated") from exc

    return TripResponse.model_validate(record)


@app.delete("/trips/{trip_id}", status_code=204)
async def delete_trip(
    trip_id: UUID,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> Response:
    record = await _load_trip(trip_id, session)
    try:
        await session.delete(record)
        await session.commit()
    except SQLAlchemyError as exc:
        await session.rollback()
        logger.exception("Failed to delete trip %s", trip_id)
        raise HTTPException(status_code=503, detail="trip could not be deleted") from exc

    return Response(status_code=204)


@app.post(
    "/trips/{trip_id}/options",
    response_model=OptionResponse,
    response_model_exclude_none=True,
    status_code=201,
)
async def create_trip_option(
    trip_id: UUID,
    option: Option,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> OptionResponse:
    await _load_trip(trip_id, session)
    record = TripOptionRecord(
        trip_id=trip_id,
        **option.model_dump(exclude={"source_url"}),
        source_url=str(option.source_url),
    )
    try:
        session.add(record)
        await session.commit()
        await session.refresh(record)
    except SQLAlchemyError as exc:
        await session.rollback()
        logger.exception("Failed to persist option for trip %s", trip_id)
        raise HTTPException(status_code=503, detail="trip option could not be saved") from exc

    return OptionResponse.model_validate(record)


@app.get(
    "/trips/{trip_id}/options",
    response_model=list[OptionResponse],
    response_model_exclude_none=True,
)
async def list_trip_options(
    trip_id: UUID,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> list[OptionResponse]:
    await _load_trip(trip_id, session)
    statement = (
        select(TripOptionRecord)
        .where(TripOptionRecord.trip_id == trip_id)
        .order_by(TripOptionRecord.created_at.desc())
    )
    try:
        result = await session.scalars(statement)
        records = result.all()
    except SQLAlchemyError as exc:
        logger.exception("Failed to list options for trip %s", trip_id)
        raise HTTPException(status_code=503, detail="trip options could not be loaded") from exc

    return [OptionResponse.model_validate(record) for record in records]


@app.patch(
    "/trips/{trip_id}/options/{option_id}",
    response_model=OptionResponse,
    response_model_exclude_none=True,
)
async def update_trip_option(
    trip_id: UUID,
    option_id: UUID,
    patch: OptionUpdate,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> OptionResponse:
    await _load_trip(trip_id, session)
    try:
        record = await session.get(TripOptionRecord, option_id)
    except SQLAlchemyError as exc:
        logger.exception("Failed to load option %s for trip %s", option_id, trip_id)
        raise HTTPException(status_code=503, detail="trip option could not be loaded") from exc

    if record is None or record.trip_id != trip_id:
        raise HTTPException(status_code=404, detail="trip option not found")

    updates = patch.model_dump(exclude_unset=True)
    if "source_url" in updates and updates["source_url"] is not None:
        updates["source_url"] = str(updates["source_url"])

    for field_name, value in updates.items():
        setattr(record, field_name, value)

    try:
        await session.commit()
        await session.refresh(record)
    except SQLAlchemyError as exc:
        await session.rollback()
        logger.exception("Failed to update option %s for trip %s", option_id, trip_id)
        raise HTTPException(status_code=503, detail="trip option could not be updated") from exc

    return OptionResponse.model_validate(record)


@app.delete("/trips/{trip_id}/options/{option_id}", status_code=204)
async def delete_trip_option(
    trip_id: UUID,
    option_id: UUID,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> Response:
    await _load_trip(trip_id, session)
    try:
        record = await session.get(TripOptionRecord, option_id)
    except SQLAlchemyError as exc:
        logger.exception("Failed to load option %s for trip %s", option_id, trip_id)
        raise HTTPException(status_code=503, detail="trip option could not be loaded") from exc

    if record is None or record.trip_id != trip_id:
        raise HTTPException(status_code=404, detail="trip option not found")

    try:
        await session.delete(record)
        await session.commit()
    except SQLAlchemyError as exc:
        await session.rollback()
        logger.exception("Failed to delete option %s for trip %s", option_id, trip_id)
        raise HTTPException(status_code=503, detail="trip option could not be deleted") from exc

    return Response(status_code=204)


@app.post(
    "/trips/{trip_id}/options/search",
    response_model=OptionSearchResponse,
    response_model_exclude_none=True,
)
async def search_trip_options(
    trip_id: UUID,
    search_request: OptionSearchRequest,
    request: Request,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> OptionSearchResponse:
    enforce_rate_limit(request, "options_search")
    trip = await _load_trip(trip_id, session)
    provider = get_option_provider()
    try:
        return await provider.search(trip, search_request)
    except ProviderValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except ProviderSearchError as exc:
        logger.exception("Option provider search failed for trip %s", trip_id)
        raise HTTPException(status_code=503, detail="option search failed") from exc


@app.post(
    "/trips/{trip_id}/itineraries",
    response_model=ItineraryDraftResponse,
    response_model_exclude_none=True,
    status_code=201,
)
async def create_trip_itinerary(
    trip_id: UUID,
    draft_request: ItineraryDraftRequest,
    request: Request,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> ItineraryDraftResponse:
    enforce_rate_limit(request, "itinerary_draft")
    trip = await _load_trip(trip_id, session)

    parent_draft: ItineraryDraftRecord | None = None
    if draft_request.parent_draft_id is not None:
        try:
            loaded_parent = await session.get(ItineraryDraftRecord, draft_request.parent_draft_id)
        except SQLAlchemyError as exc:
            logger.exception(
                "Failed to load parent draft %s for trip %s",
                draft_request.parent_draft_id,
                trip_id,
            )
            raise HTTPException(
                status_code=503,
                detail="parent itinerary draft could not be loaded",
            ) from exc
        if loaded_parent is None or loaded_parent.trip_id != trip_id:
            raise HTTPException(
                status_code=422,
                detail="parent_draft_id must belong to this trip",
            )
        parent_draft = loaded_parent

    deduped_ids = list(dict.fromkeys(draft_request.selected_option_ids))
    selected_options: list[TripOptionRecord] = []
    if deduped_ids:
        statement = select(TripOptionRecord).where(
            TripOptionRecord.trip_id == trip_id,
            TripOptionRecord.id.in_(deduped_ids),
        )
        try:
            result = await session.scalars(statement)
            loaded = list(result.all())
        except SQLAlchemyError as exc:
            logger.exception("Failed to load selected options for trip %s", trip_id)
            raise HTTPException(
                status_code=503,
                detail="trip options could not be loaded",
            ) from exc

        by_id = {opt.id: opt for opt in loaded}
        if len(by_id) != len(deduped_ids):
            raise HTTPException(
                status_code=422,
                detail="selected_option_ids must belong to this trip",
            )
        selected_options = [by_id[option_id] for option_id in deduped_ids]

    try:
        draft = await draft_itinerary(
            trip,
            selected_options,
            draft_request.notes,
            parent_draft=parent_draft,
        )
    except ItineraryDraftingError as exc:
        logger.exception("Failed to draft itinerary for trip %s", trip_id)
        raise HTTPException(
            status_code=503,
            detail="itinerary could not be drafted",
        ) from exc

    record = ItineraryDraftRecord(
        trip_id=trip_id,
        selected_option_ids=[str(option_id) for option_id in deduped_ids],
        days=[day.model_dump() for day in draft.days],
        tradeoff_summary=draft.tradeoff_summary,
        generator=draft.generator,
        model=draft.model,
    )
    try:
        session.add(record)
        await session.commit()
        await session.refresh(record)
    except SQLAlchemyError as exc:
        await session.rollback()
        logger.exception("Failed to persist itinerary draft for trip %s", trip_id)
        raise HTTPException(
            status_code=503,
            detail="itinerary draft could not be saved",
        ) from exc

    return ItineraryDraftResponse.model_validate(record)


@app.get(
    "/trips/{trip_id}/itineraries",
    response_model=list[ItineraryDraftResponse],
    response_model_exclude_none=True,
)
async def list_trip_itineraries(
    trip_id: UUID,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> list[ItineraryDraftResponse]:
    await _load_trip(trip_id, session)
    statement = (
        select(ItineraryDraftRecord)
        .where(ItineraryDraftRecord.trip_id == trip_id)
        .order_by(ItineraryDraftRecord.created_at.desc())
    )
    try:
        result = await session.scalars(statement)
        records = result.all()
    except SQLAlchemyError as exc:
        logger.exception("Failed to list itinerary drafts for trip %s", trip_id)
        raise HTTPException(
            status_code=503,
            detail="itinerary drafts could not be loaded",
        ) from exc

    return [ItineraryDraftResponse.model_validate(record) for record in records]


@app.delete("/trips/{trip_id}/itineraries/{itinerary_id}", status_code=204)
async def delete_trip_itinerary(
    trip_id: UUID,
    itinerary_id: UUID,
    session: Annotated[AsyncSession, Depends(database_session)],
) -> Response:
    await _load_trip(trip_id, session)
    try:
        record = await session.get(ItineraryDraftRecord, itinerary_id)
    except SQLAlchemyError as exc:
        logger.exception("Failed to load itinerary draft %s for trip %s", itinerary_id, trip_id)
        raise HTTPException(
            status_code=503,
            detail="itinerary draft could not be loaded",
        ) from exc

    if record is None or record.trip_id != trip_id:
        raise HTTPException(status_code=404, detail="itinerary draft not found")

    try:
        await session.delete(record)
        await session.commit()
    except SQLAlchemyError as exc:
        await session.rollback()
        logger.exception("Failed to delete itinerary draft %s for trip %s", itinerary_id, trip_id)
        raise HTTPException(
            status_code=503,
            detail="itinerary draft could not be deleted",
        ) from exc

    return Response(status_code=204)
