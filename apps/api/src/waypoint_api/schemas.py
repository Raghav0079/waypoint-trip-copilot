from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import (
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    HttpUrl,
    StringConstraints,
    model_validator,
)

NonEmptyString = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


def parse_money(value: object) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (Decimal, int, float)):
        raise ValueError("must be a JSON number")
    amount = Decimal(str(value))
    if not amount.is_finite():
        raise ValueError("must be finite")
    return amount


Money = Annotated[Decimal, BeforeValidator(parse_money), Field(ge=0)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class TripRequest(StrictModel):
    destination: NonEmptyString
    start: date
    end: date
    budget_total: Money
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
    total_price: Money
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
