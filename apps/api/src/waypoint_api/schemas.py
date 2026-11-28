from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    HttpUrl,
    StringConstraints,
    model_validator,
)

NonEmptyString = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TripRequest(StrictModel):
    destination: NonEmptyString
    start: date
    end: date
    budget_total: Decimal = Field(ge=0)
    currency: str = Field(default="INR", pattern=r"^[A-Z]{3}$")
    pace: Literal["relaxed", "balanced", "packed"]
    preferences: list[str]
    constraints: list[str]

    @model_validator(mode="after")
    def end_must_follow_start(self) -> "TripRequest":
        if self.end <= self.start:
            raise ValueError("end must be after start")
        return self


class Option(StrictModel):
    kind: Literal["flight", "lodging"]
    label: NonEmptyString
    total_price: Decimal = Field(ge=0)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    cancellation: Literal["free", "partial", "non_refundable", "unknown"]
    travel_minutes: int | None = Field(default=None, ge=0)
    location_note: str | None = None
    source_url: HttpUrl
    checked_at: AwareDatetime
    origin: Literal["api", "manual"]


class ItineraryAssumption(StrictModel):
    label: NonEmptyString
    detail: NonEmptyString


class ItineraryDay(StrictModel):
    day: int = Field(ge=1)
    plan: list[str]
    assumptions: list[ItineraryAssumption]
