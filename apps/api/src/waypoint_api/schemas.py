from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    HttpUrl,
    PlainSerializer,
    StringConstraints,
    model_validator,
)

NonEmptyString = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


def parse_iso_date(value: object) -> date:
    if isinstance(value, datetime):
        raise ValueError("must be a date without a time")
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            parsed = date.fromisoformat(value)
        except ValueError as exc:
            raise ValueError("must be an ISO 8601 date") from exc
        if parsed.isoformat() != value:
            raise ValueError("must be an ISO 8601 date")
        return parsed
    raise ValueError("must be an ISO 8601 date")


ISODate = Annotated[date, BeforeValidator(parse_iso_date)]


def parse_aware_datetime(value: object) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError as exc:
            raise ValueError("must be an ISO 8601 datetime") from exc
    else:
        raise ValueError("must be an ISO 8601 datetime")

    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("must include a timezone offset")
    return parsed


ISOAwareDatetime = Annotated[AwareDatetime, BeforeValidator(parse_aware_datetime)]


def parse_uuid(value: object) -> UUID:
    if isinstance(value, UUID):
        return value
    if isinstance(value, str):
        try:
            return UUID(value)
        except ValueError as exc:
            raise ValueError("must be a valid UUID") from exc
    raise ValueError("must be a valid UUID")


CoercedUUID = Annotated[UUID, BeforeValidator(parse_uuid)]


def parse_money(value: object) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (Decimal, int, float)):
        raise ValueError("must be a JSON number")
    amount = Decimal(str(value))
    if not amount.is_finite():
        raise ValueError("must be finite")
    return amount


Money = Annotated[
    Decimal,
    BeforeValidator(parse_money),
    PlainSerializer(float, return_type=float, when_used="json"),
    Field(ge=0, max_digits=18, decimal_places=4),
]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class TripRequest(StrictModel):
    destination: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
    ]
    start: ISODate
    end: ISODate
    budget_total: Money
    currency: str = Field(default="INR", pattern=r"^[A-Z]{3}$")
    pace: Literal["relaxed", "balanced", "packed"]
    preferences: list[NonEmptyString]
    constraints: list[NonEmptyString]

    @model_validator(mode="after")
    def end_must_follow_start(self) -> "TripRequest":
        if self.end <= self.start:
            raise ValueError("end must be after start")
        return self


class TripResponse(TripRequest):
    model_config = ConfigDict(extra="forbid", strict=True, from_attributes=True)

    id: UUID
    created_at: ISOAwareDatetime


class TripUpdate(StrictModel):
    destination: (
        Annotated[
            str,
            StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
        ]
        | None
    ) = None
    start: ISODate | None = None
    end: ISODate | None = None
    budget_total: Money | None = None
    currency: Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")] | None = None
    pace: Literal["relaxed", "balanced", "packed"] | None = None
    preferences: list[NonEmptyString] | None = None
    constraints: list[NonEmptyString] | None = None

    @model_validator(mode="after")
    def validate_patch(self) -> "TripUpdate":
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        for field_name in self.model_fields_set:
            if getattr(self, field_name) is None:
                raise ValueError(f"{field_name} cannot be null")
        return self


class Option(StrictModel):
    kind: Literal["flight", "lodging"]
    label: NonEmptyString
    total_price: Money
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    cancellation: Literal["free", "partial", "non_refundable", "unknown"]
    travel_minutes: int | None = Field(default=None, ge=0)
    location_note: str | None = None
    source_url: HttpUrl
    checked_at: ISOAwareDatetime
    origin: Literal["api", "manual"]


class OptionResponse(Option):
    model_config = ConfigDict(extra="forbid", strict=True, from_attributes=True)

    id: UUID
    trip_id: UUID
    created_at: ISOAwareDatetime


class OptionUpdate(StrictModel):
    kind: Literal["flight", "lodging"] | None = None
    label: NonEmptyString | None = None
    total_price: Money | None = None
    currency: Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")] | None = None
    cancellation: Literal["free", "partial", "non_refundable", "unknown"] | None = None
    travel_minutes: int | None = Field(default=None, ge=0)
    location_note: str | None = None
    source_url: HttpUrl | None = None
    checked_at: ISOAwareDatetime | None = None
    origin: Literal["api", "manual"] | None = None

    @model_validator(mode="after")
    def validate_patch(self) -> "OptionUpdate":
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        nullable_fields = {"travel_minutes", "location_note"}
        for field_name in self.model_fields_set:
            if field_name not in nullable_fields and getattr(self, field_name) is None:
                raise ValueError(f"{field_name} cannot be null")
        return self


def parse_iata_code(value: object) -> object:
    if isinstance(value, str):
        return value.strip().upper()
    return value


IATACode = Annotated[
    str,
    BeforeValidator(parse_iata_code),
    StringConstraints(pattern=r"^[A-Z]{3}$"),
]


class OptionSearchRequest(StrictModel):
    kind: Literal["flight", "lodging"]
    origin_code: IATACode | None = None
    destination_code: IATACode | None = None
    adults: int = Field(default=1, ge=1, le=9)
    max_results: int = Field(default=5, ge=1, le=10)


class OptionSearchResponse(StrictModel):
    provider: Literal["amadeus", "sandbox"]
    is_live: bool
    options: list[Option]


class ItineraryAssumption(StrictModel):
    label: NonEmptyString
    detail: NonEmptyString


class ItineraryDay(StrictModel):
    day: int = Field(ge=1)
    plan: list[NonEmptyString] = Field(min_length=1)
    assumptions: list[ItineraryAssumption]


DraftNotes = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=500),
]


class ItineraryDraftRequest(StrictModel):
    selected_option_ids: list[CoercedUUID] = Field(default_factory=list, max_length=10)
    notes: DraftNotes | None = None
    parent_draft_id: CoercedUUID | None = None


class ItineraryDraftResponse(StrictModel):
    model_config = ConfigDict(extra="forbid", strict=True, from_attributes=True)

    id: UUID
    trip_id: UUID
    selected_option_ids: list[CoercedUUID]
    days: list[ItineraryDay] = Field(min_length=1)
    tradeoff_summary: NonEmptyString
    generator: Literal["nvidia_nim", "fallback"]
    model: NonEmptyString | None = None
    created_at: ISOAwareDatetime
