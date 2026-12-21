from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from waypoint_api.schemas import ItineraryDraftRequest, Option, TripRequest


def test_trip_request_defaults_currency_to_inr() -> None:
    trip = TripRequest.model_validate_json(
        """
        {
            "destination": "Jaipur",
            "start": "2027-01-10",
            "end": "2027-01-12",
            "budget_total": 25000,
            "pace": "balanced",
            "preferences": [],
            "constraints": []
        }
        """
    )

    assert trip.currency == "INR"


def test_trip_request_rejects_non_increasing_dates() -> None:
    with pytest.raises(ValidationError):
        TripRequest.model_validate_json(
            """
            {
                "destination": "Jaipur",
                "start": "2027-01-12",
                "end": "2027-01-12",
                "budget_total": 25000,
                "pace": "balanced",
                "preferences": [],
                "constraints": []
            }
            """
        )


def test_trip_request_rejects_string_budget() -> None:
    with pytest.raises(ValidationError):
        TripRequest.model_validate_json(
            """
            {
                "destination": "Jaipur",
                "start": "2027-01-10",
                "end": "2027-01-12",
                "budget_total": "25000",
                "pace": "balanced",
                "preferences": [],
                "constraints": []
            }
            """
        )


def test_option_requires_provenance_fields() -> None:
    with pytest.raises(ValidationError):
        Option.model_validate(
            {
                "kind": "flight",
                "label": "Example flight",
                "total_price": 12000,
                "currency": "INR",
                "cancellation": "unknown",
                "origin": "api",
            }
        )


def test_option_requires_timezone_aware_checked_at() -> None:
    with pytest.raises(ValidationError):
        Option.model_validate(
            {
                "kind": "flight",
                "label": "Example flight",
                "total_price": 12000,
                "currency": "INR",
                "cancellation": "unknown",
                "source_url": "https://provider.example/flights/1",
                "checked_at": datetime(2027, 1, 1),
                "origin": "api",
            }
        )


def test_option_accepts_source_url_and_aware_checked_at() -> None:
    option = Option.model_validate(
        {
            "kind": "flight",
            "label": "Example flight",
            "total_price": 12000,
            "currency": "INR",
            "cancellation": "unknown",
            "source_url": "https://provider.example/flights/1",
            "checked_at": datetime(2027, 1, 1, tzinfo=UTC),
            "origin": "api",
        }
    )

    assert option.currency == "INR"


def test_itinerary_draft_request_rejects_empty_notes() -> None:
    with pytest.raises(ValidationError):
        ItineraryDraftRequest.model_validate({"notes": "   "})
