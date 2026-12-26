import asyncio
import json
import logging
import os
import time
from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal
from typing import Literal

import httpx
from pydantic import Field, ValidationError

from waypoint_api.models import ItineraryDraftRecord, TripOptionRecord, TripRecord
from waypoint_api.schemas import (
    ItineraryAssumption,
    ItineraryDay,
    NonEmptyString,
    StrictModel,
)

logger = logging.getLogger(__name__)

DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1"
DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b"
DEFAULT_NVIDIA_TIMEOUT_SECONDS = 45.0
_RETRYABLE_STATUS_CODES = frozenset({502, 503, 504})
_MAX_ATTEMPTS = 2
_RETRY_BACKOFF_SECONDS = 0.25


class ItineraryDraftingError(RuntimeError):
    pass


class _ItineraryLLMOutput(StrictModel):
    tradeoff_summary: NonEmptyString
    days: list[ItineraryDay] = Field(min_length=1)


@dataclass(frozen=True, slots=True)
class DraftResult:
    days: list[ItineraryDay]
    tradeoff_summary: str
    generator: Literal["nvidia_nim", "fallback"]
    model: str | None


def _summarize_budget(
    trip: TripRecord,
    selected_options: list[TripOptionRecord],
) -> tuple[str, list[str]]:
    if not selected_options:
        return (
            f"No flight or lodging options selected yet; full {trip.currency} "
            f"{trip.budget_total:,.2f} budget remains unallocated.",
            [],
        )

    matching = [opt for opt in selected_options if opt.currency == trip.currency]
    mismatched = [opt for opt in selected_options if opt.currency != trip.currency]
    matching_sum = sum((opt.total_price for opt in matching), Decimal("0"))
    remaining = trip.budget_total - matching_sum

    parts = [
        f"Selected {trip.currency} options total {trip.currency} {matching_sum:,.2f}, "
        f"leaving {trip.currency} {remaining:,.2f} of the {trip.currency} "
        f"{trip.budget_total:,.2f} budget."
    ]
    if mismatched:
        by_currency: dict[str, Decimal] = {}
        for opt in mismatched:
            current = by_currency.get(opt.currency, Decimal("0"))
            by_currency[opt.currency] = current + opt.total_price
        breakdown = ", ".join(
            f"{code} {total:,.2f}" for code, total in sorted(by_currency.items())
        )
        parts.append(
            f"Unconverted options in other currencies (excluded from {trip.currency} "
            f"remaining budget): {breakdown}."
        )
    cancellations = ", ".join(f"{opt.kind}: {opt.cancellation}" for opt in selected_options)
    parts.append(f"Cancellation terms: {cancellations}.")

    option_lines = [
        (
            f"- [{opt.kind}] {opt.label}: {opt.currency} {opt.total_price:,.2f}, "
            f"cancellation={opt.cancellation}, "
            "travel_minutes="
            f"{opt.travel_minutes if opt.travel_minutes is not None else 'unknown'}, "
            f"note={opt.location_note or 'none'}, "
            f"source_url={opt.source_url}, "
            f"checked_at={opt.checked_at.isoformat()}"
        )
        for opt in selected_options
    ]
    return " ".join(parts), option_lines


def _strip_json_fences(raw: str) -> str:
    text = raw.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    return text


def _build_fallback_draft(
    trip: TripRecord,
    selected_options: list[TripOptionRecord],
    notes: str | None,
    parent_draft: ItineraryDraftRecord | None = None,
) -> DraftResult:
    total_days = max(1, (trip.end - trip.start).days + 1)
    budget_summary, _ = _summarize_budget(trip, selected_options)
    flights = [opt for opt in selected_options if opt.kind == "flight"]
    lodgings = [opt for opt in selected_options if opt.kind == "lodging"]

    pace_guidance = {
        "relaxed": "1-2 unhurried anchors with generous rest breaks",
        "balanced": "2-3 well-spaced highlights plus local neighborhood time",
        "packed": "early start with 3-4 tightly sequenced stops",
    }.get(trip.pace, "balanced daily pacing")

    pref_text = ", ".join(trip.preferences) if trip.preferences else "core local highlights"
    constraint_text = ", ".join(trip.constraints) if trip.constraints else "standard local transit"

    days: list[ItineraryDay] = []
    for index in range(total_days):
        day_num = index + 1
        current_date = trip.start + timedelta(days=index)
        plan: list[str] = []

        if day_num == 1:
            if flights:
                plan.append(
                    f"{current_date.isoformat()}: Arrive via {flights[0].label} "
                    f"({flights[0].currency} {flights[0].total_price:,.2f})."
                )
            else:
                plan.append(
                    f"{current_date.isoformat()}: Arrive in {trip.destination} and settle in."
                )
            if lodgings:
                plan.append(
                    f"Check in to {lodgings[0].label}"
                    + (f" ({lodgings[0].location_note})." if lodgings[0].location_note else ".")
                )
            plan.append(
                f"Afternoon orientation walk focused on {pref_text} ({pace_guidance})."
            )
        elif day_num == total_days:
            plan.append(
                f"{current_date.isoformat()}: Morning flex block for {pref_text} near base."
            )
            if lodgings:
                plan.append(f"Check out from {lodgings[0].label} with transit buffer.")
            if flights:
                plan.append(f"Depart using {flights[0].label} route/schedule.")
            else:
                plan.append(f"Depart {trip.destination} with buffer for local transfers.")
        else:
            plan.append(
                f"{current_date.isoformat()}: Morning and midday exploration tailored to "
                f"{pref_text} ({pace_guidance})."
            )
            plan.append(
                f"Afternoon & evening planned around constraints: {constraint_text}."
            )

        if notes and day_num == 1:
            plan.append(f"User focus note applied: {notes}.")
        if parent_draft is not None and day_num == 1:
            plan.append(f"Refined from draft {str(parent_draft.id)[:8]}.")

        assumptions = [
            ItineraryAssumption(
                label="Fallback baseline",
                detail=(
                    "Generated deterministically because NVIDIA_API_KEY is not configured; "
                    "add NVIDIA_API_KEY for an AI-tailored day plan."
                ),
            ),
            ItineraryAssumption(
                label="Unpriced daily activities",
                detail=(
                    "Local meals, attraction tickets, and intra-city transfers are not "
                    "included in verified option totals."
                ),
            ),
        ]
        if not flights or not lodgings:
            assumptions.append(
                ItineraryAssumption(
                    label="Missing grounded options",
                    detail=(
                        "Select both a verified flight and lodging option to lock in "
                        "exact transit timing and remaining budget."
                    ),
                )
            )
        days.append(ItineraryDay(day=day_num, plan=plan, assumptions=assumptions))

    return DraftResult(
        days=days,
        tradeoff_summary=budget_summary,
        generator="fallback",
        model=None,
    )


def _build_messages(
    trip: TripRecord,
    selected_options: list[TripOptionRecord],
    notes: str | None,
    parent_draft: ItineraryDraftRecord | None = None,
) -> list[dict[str, str]]:
    total_days = max(1, (trip.end - trip.start).days + 1)
    budget_summary, option_lines = _summarize_budget(trip, selected_options)
    options_block = "\n".join(option_lines) if option_lines else "- None selected"
    refinement_block = ""
    if parent_draft is not None:
        previous_json = json.dumps(
            {
                "tradeoff_summary": parent_draft.tradeoff_summary,
                "days": parent_draft.days,
            },
            ensure_ascii=False,
        )
        refinement_block = (
            f"\n\nPrevious draft to refine (preserve unchanged parts unless notes or "
            f"selected options require updates):\n{previous_json}"
        )

    system_prompt = (
        "You are Waypoint, a careful trip-decision copilot. Draft a realistic day-by-day "
        "itinerary and trade-off summary without booking anything.\n"
        "STRICT RULES:\n"
        "1. Return ONLY a valid JSON object matching:\n"
        '   {"tradeoff_summary": string, "days": [{"day": int, "plan": [string, ...], '
        '"assumptions": [{"label": string, "detail": string}, ...]}]}\n'
        "2. NEVER invent, guess, or alter prices, currencies, cancellation policies, or URLs. "
        "Only cite prices/terms from the verified options provided.\n"
        "3. State explicit assumptions for anything unverified (e.g., opening hours, local "
        "transit buffers, meal/ticket estimates, missing flight/lodging).\n"
        "4. Respect the requested pace, preferences, and constraints."
    )

    user_prompt = (
        f"Trip details:\n"
        f"- Destination: {trip.destination}\n"
        f"- Dates: {trip.start.isoformat()} to {trip.end.isoformat()} "
        f"({total_days} calendar days)\n"
        f"- Pace: {trip.pace}\n"
        f"- Budget: {trip.currency} {trip.budget_total:,.2f}\n"
        f"- Preferences: {', '.join(trip.preferences) if trip.preferences else 'none'}\n"
        f"- Constraints: {', '.join(trip.constraints) if trip.constraints else 'none'}\n"
        f"- Focus notes: {notes or 'none'}\n\n"
        f"Verified selected options:\n{options_block}\n\n"
        f"Verified budget summary:\n{budget_summary}{refinement_block}\n\n"
        f"Draft days 1 through {total_days} in JSON."
    )
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]


def _fallback_on_error_enabled() -> bool:
    return os.getenv("NVIDIA_NIM_FALLBACK_ON_ERROR", "").strip().lower() in {
        "1",
        "true",
        "yes",
    }


async def draft_itinerary(
    trip: TripRecord,
    selected_options: list[TripOptionRecord],
    notes: str | None = None,
    parent_draft: ItineraryDraftRecord | None = None,
) -> DraftResult:
    api_key = os.getenv("NVIDIA_API_KEY", "").strip()
    if not api_key:
        return _build_fallback_draft(trip, selected_options, notes, parent_draft=parent_draft)

    base_url = os.getenv("NVIDIA_NIM_BASE_URL", DEFAULT_NVIDIA_BASE_URL).strip().rstrip("/")
    model = os.getenv("NVIDIA_NIM_MODEL", DEFAULT_NVIDIA_MODEL).strip() or DEFAULT_NVIDIA_MODEL
    timeout_raw = os.getenv("NVIDIA_NIM_TIMEOUT_SECONDS", "").strip()
    try:
        timeout_seconds = float(timeout_raw) if timeout_raw else DEFAULT_NVIDIA_TIMEOUT_SECONDS
    except ValueError:
        timeout_seconds = DEFAULT_NVIDIA_TIMEOUT_SECONDS

    payload: dict[str, object] = {
        "model": model,
        "messages": _build_messages(trip, selected_options, notes, parent_draft=parent_draft),
        "temperature": 0.2,
        "max_tokens": 4096,
        "stream": False,
        "response_format": {"type": "json_object"},
    }
    if "nemotron-3.5" in model:
        payload["chat_template_kwargs"] = {"enable_thinking": False}
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    started = time.monotonic()
    body: dict[str, object] | None = None
    last_error: Exception | None = None

    try:
        async with httpx.AsyncClient(timeout=timeout_seconds) as client:
            for attempt in range(_MAX_ATTEMPTS):
                try:
                    response = await client.post(
                        f"{base_url}/chat/completions",
                        headers=headers,
                        json=payload,
                    )
                    if (
                        response.status_code in _RETRYABLE_STATUS_CODES
                        and attempt + 1 < _MAX_ATTEMPTS
                    ):
                        await asyncio.sleep(_RETRY_BACKOFF_SECONDS * (attempt + 1))
                        continue
                    response.raise_for_status()
                    parsed_body = response.json()
                    if not isinstance(parsed_body, dict):
                        raise ValueError("expected JSON object response")
                    body = parsed_body
                    break
                except (httpx.ConnectError, httpx.ReadTimeout) as exc:
                    last_error = exc
                    if attempt + 1 < _MAX_ATTEMPTS:
                        await asyncio.sleep(_RETRY_BACKOFF_SECONDS * (attempt + 1))
                        continue
                    raise
                except (httpx.HTTPError, ValueError) as exc:
                    last_error = exc
                    raise
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning(
            json.dumps(
                {
                    "event": "itinerary_draft_failed",
                    "generator": "nvidia_nim",
                    "model": model,
                    "duration_ms": round((time.monotonic() - started) * 1000, 1),
                    "error_type": type(exc).__name__,
                    "fallback": _fallback_on_error_enabled(),
                }
            )
        )
        if _fallback_on_error_enabled():
            return _build_fallback_draft(trip, selected_options, notes, parent_draft=parent_draft)
        raise ItineraryDraftingError("NVIDIA NIM request failed") from (last_error or exc)

    if body is None:
        if _fallback_on_error_enabled():
            return _build_fallback_draft(trip, selected_options, notes, parent_draft=parent_draft)
        raise ItineraryDraftingError("NVIDIA NIM request failed")

    try:
        choices = body["choices"]
        if not isinstance(choices, list) or not choices:
            raise TypeError("missing choices")
        content = choices[0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as exc:
        if _fallback_on_error_enabled():
            return _build_fallback_draft(trip, selected_options, notes, parent_draft=parent_draft)
        raise ItineraryDraftingError("NVIDIA NIM returned an unexpected response shape") from exc

    if not isinstance(content, str) or not content.strip():
        if _fallback_on_error_enabled():
            return _build_fallback_draft(trip, selected_options, notes, parent_draft=parent_draft)
        raise ItineraryDraftingError("NVIDIA NIM returned empty content")

    cleaned = _strip_json_fences(content)
    try:
        parsed_json = json.loads(cleaned)
        validated = _ItineraryLLMOutput.model_validate(parsed_json)
    except (json.JSONDecodeError, ValidationError) as exc:
        if _fallback_on_error_enabled():
            return _build_fallback_draft(trip, selected_options, notes, parent_draft=parent_draft)
        raise ItineraryDraftingError("NVIDIA NIM returned invalid itinerary JSON") from exc

    logger.info(
        json.dumps(
            {
                "event": "itinerary_draft_succeeded",
                "generator": "nvidia_nim",
                "model": model,
                "duration_ms": round((time.monotonic() - started) * 1000, 1),
                "refined": parent_draft is not None,
            }
        )
    )
    return DraftResult(
        days=validated.days,
        tradeoff_summary=validated.tradeoff_summary,
        generator="nvidia_nim",
        model=model,
    )
