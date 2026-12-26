import asyncio
import json
import logging
import os
import re
import time
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from threading import Lock
from typing import Protocol
from urllib.parse import quote

import httpx

from waypoint_api.models import TripRecord
from waypoint_api.schemas import Option, OptionSearchRequest, OptionSearchResponse

logger = logging.getLogger(__name__)

DEFAULT_AMADEUS_BASE_URL = "https://test.api.amadeus.com"
DEFAULT_PROVIDER_TIMEOUT_SECONDS = 20.0
_RETRYABLE_STATUS_CODES = frozenset({502, 503, 504})
_MAX_ATTEMPTS = 2
_RETRY_BACKOFF_SECONDS = 0.25
_TOKEN_EXPIRY_BUFFER_SECONDS = 60.0
_DEFAULT_TOKEN_TTL_SECONDS = 1740.0
_SEARCH_CACHE_TTL_SECONDS = 300.0
_SEARCH_CACHE_MAX_ENTRIES = 64

_DURATION_RE = re.compile(r"^PT(?:(\d+)H)?(?:(\d+)M)?")

_cache_lock = Lock()
_token_cache: dict[tuple[str, str], tuple[str, float]] = {}
_search_cache: dict[tuple[object, ...], tuple[OptionSearchResponse, float]] = {}


def clear_provider_caches() -> None:
    with _cache_lock:
        _token_cache.clear()
        _search_cache.clear()


async def _request_with_retry(
    client: httpx.AsyncClient,
    method: str,
    url: str,
    **kwargs: object,
) -> httpx.Response:
    for attempt in range(_MAX_ATTEMPTS):
        try:
            if method == "POST":
                response = await client.post(url, **kwargs)  # type: ignore[arg-type]
            else:
                response = await client.get(url, **kwargs)  # type: ignore[arg-type]
        except (httpx.ConnectError, httpx.ReadTimeout):
            if attempt + 1 < _MAX_ATTEMPTS:
                await asyncio.sleep(_RETRY_BACKOFF_SECONDS * (attempt + 1))
                continue
            raise
        if response.status_code in _RETRYABLE_STATUS_CODES and attempt + 1 < _MAX_ATTEMPTS:
            await asyncio.sleep(_RETRY_BACKOFF_SECONDS * (attempt + 1))
            continue
        return response
    raise RuntimeError("unreachable retry loop exit")


class ProviderSearchError(RuntimeError):
    pass


class ProviderValidationError(ValueError):
    pass


class OptionProvider(Protocol):
    async def search(
        self,
        trip: TripRecord,
        request: OptionSearchRequest,
    ) -> OptionSearchResponse: ...


def _parse_iso_duration_minutes(value: object) -> int | None:
    if not isinstance(value, str):
        return None
    match = _DURATION_RE.match(value)
    if not match:
        return None
    hours = int(match.group(1) or 0)
    minutes = int(match.group(2) or 0)
    if hours == 0 and minutes == 0:
        return None
    return hours * 60 + minutes


def _parse_price(value: object) -> Decimal | None:
    if isinstance(value, (int, float, Decimal)) and not isinstance(value, bool):
        amount = Decimal(str(value))
    elif isinstance(value, str):
        try:
            amount = Decimal(value.strip())
        except InvalidOperation:
            return None
    else:
        return None
    if not amount.is_finite() or amount < 0:
        return None
    return amount


def _build_api_option(
    *,
    kind: str,
    label: str,
    total_price: Decimal,
    currency: str,
    cancellation: str,
    source_url: str,
    checked_at: datetime,
    travel_minutes: int | None = None,
    location_note: str | None = None,
) -> Option:
    return Option.model_validate(
        {
            "kind": kind,
            "label": label,
            "total_price": total_price,
            "currency": currency,
            "cancellation": cancellation,
            "travel_minutes": travel_minutes,
            "location_note": location_note,
            "source_url": source_url,
            "checked_at": checked_at,
            "origin": "api",
        }
    )


class SandboxOptionProvider:
    """Deterministic reference provider used when live provider keys are unset."""

    async def search(
        self,
        trip: TripRecord,
        request: OptionSearchRequest,
    ) -> OptionSearchResponse:
        now = datetime.now(UTC)
        dest_slug = quote(trip.destination.lower().replace(" ", "-"))
        nights = max(1, (trip.end - trip.start).days)
        origin = request.origin_code or "ORG"
        dest = request.destination_code or trip.destination[:3].upper()

        if request.kind == "flight":
            candidates = [
                _build_api_option(
                    kind="flight",
                    label=f"Value Direct ({origin} -> {dest})",
                    total_price=round(trip.budget_total * Decimal("0.28"), 2),
                    currency=trip.currency,
                    cancellation="non_refundable",
                    travel_minutes=110,
                    location_note="Sandbox reference quote (not live pricing)",
                    source_url=f"https://sandbox.waypoint.local/flights/{dest_slug}/value-direct",
                    checked_at=now,
                ),
                _build_api_option(
                    kind="flight",
                    label=f"Flex Morning ({origin} -> {dest})",
                    total_price=round(trip.budget_total * Decimal("0.35"), 2),
                    currency=trip.currency,
                    cancellation="partial",
                    travel_minutes=95,
                    location_note="Sandbox reference quote (not live pricing)",
                    source_url=f"https://sandbox.waypoint.local/flights/{dest_slug}/flex-morning",
                    checked_at=now,
                ),
                _build_api_option(
                    kind="flight",
                    label=f"Refundable Prime ({origin} -> {dest})",
                    total_price=round(trip.budget_total * Decimal("0.42"), 2),
                    currency=trip.currency,
                    cancellation="free",
                    travel_minutes=85,
                    location_note="Sandbox reference quote (not live pricing)",
                    source_url=(
                        f"https://sandbox.waypoint.local/flights/{dest_slug}/refundable-prime"
                    ),
                    checked_at=now,
                ),
            ]
        else:
            candidates = [
                _build_api_option(
                    kind="lodging",
                    label=f"{trip.destination} Central Guesthouse ({nights}n)",
                    total_price=round(trip.budget_total * Decimal("0.24"), 2),
                    currency=trip.currency,
                    cancellation="free",
                    travel_minutes=20,
                    location_note="Sandbox reference quote (not live pricing); central",
                    source_url=(
                        f"https://sandbox.waypoint.local/lodging/{dest_slug}/central-guesthouse"
                    ),
                    checked_at=now,
                ),
                _build_api_option(
                    kind="lodging",
                    label=f"{trip.destination} Boutique Stay ({nights}n)",
                    total_price=round(trip.budget_total * Decimal("0.36"), 2),
                    currency=trip.currency,
                    cancellation="partial",
                    travel_minutes=12,
                    location_note="Sandbox reference quote (not live pricing); walkable core",
                    source_url=f"https://sandbox.waypoint.local/lodging/{dest_slug}/boutique-stay",
                    checked_at=now,
                ),
                _build_api_option(
                    kind="lodging",
                    label=f"{trip.destination} Quiet Outskirts Inn ({nights}n)",
                    total_price=round(trip.budget_total * Decimal("0.18"), 2),
                    currency=trip.currency,
                    cancellation="non_refundable",
                    travel_minutes=40,
                    location_note="Sandbox reference quote (not live pricing); 40 min transit",
                    source_url=f"https://sandbox.waypoint.local/lodging/{dest_slug}/outskirts-inn",
                    checked_at=now,
                ),
            ]

        return OptionSearchResponse(
            provider="sandbox",
            is_live=False,
            options=candidates[: request.max_results],
        )


class AmadeusOptionProvider:
    def __init__(
        self,
        client_id: str,
        client_secret: str,
        base_url: str = DEFAULT_AMADEUS_BASE_URL,
        timeout_seconds: float = DEFAULT_PROVIDER_TIMEOUT_SECONDS,
    ) -> None:
        self.client_id = client_id
        self.client_secret = client_secret
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds

    async def _fetch_access_token(self, client: httpx.AsyncClient) -> str:
        cache_key = (self.base_url, self.client_id)
        now = time.monotonic()
        with _cache_lock:
            cached = _token_cache.get(cache_key)
            if cached is not None and cached[1] > now:
                return cached[0]

        try:
            response = await _request_with_retry(
                client,
                "POST",
                f"{self.base_url}/v1/security/oauth2/token",
                data={
                    "grant_type": "client_credentials",
                    "client_id": self.client_id,
                    "client_secret": self.client_secret,
                },
            )
            response.raise_for_status()
            payload = response.json()
            token = payload.get("access_token")
            expires_in = payload.get("expires_in")
        except (httpx.HTTPError, ValueError) as exc:
            raise ProviderSearchError("Amadeus authentication failed") from exc

        if not isinstance(token, str) or not token:
            raise ProviderSearchError("Amadeus authentication returned no token")

        ttl = (
            max(0.0, float(expires_in) - _TOKEN_EXPIRY_BUFFER_SECONDS)
            if isinstance(expires_in, (int, float)) and not isinstance(expires_in, bool)
            else _DEFAULT_TOKEN_TTL_SECONDS
        )
        if ttl > 0:
            with _cache_lock:
                _token_cache[cache_key] = (token, time.monotonic() + ttl)
        return token

    async def _search_flights(
        self,
        client: httpx.AsyncClient,
        token: str,
        trip: TripRecord,
        request: OptionSearchRequest,
    ) -> list[Option]:
        if not request.origin_code or not request.destination_code:
            raise ProviderValidationError(
                "origin_code and destination_code (3-letter IATA) are required for flight search"
            )

        params = {
            "originLocationCode": request.origin_code,
            "destinationLocationCode": request.destination_code,
            "departureDate": trip.start.isoformat(),
            "returnDate": trip.end.isoformat(),
            "adults": str(request.adults),
            "currencyCode": trip.currency,
            "max": str(request.max_results),
        }
        try:
            response = await _request_with_retry(
                client,
                "GET",
                f"{self.base_url}/v2/shopping/flight-offers",
                headers={"Authorization": f"Bearer {token}"},
                params=params,
            )
            response.raise_for_status()
            data = response.json().get("data", [])
        except (httpx.HTTPError, ValueError) as exc:
            raise ProviderSearchError("Amadeus flight search failed") from exc

        if not isinstance(data, list):
            raise ProviderSearchError("Amadeus flight search returned invalid data")

        checked_at = datetime.now(UTC)
        source_url = (
            f"{self.base_url}/v2/shopping/flight-offers"
            f"?originLocationCode={request.origin_code}"
            f"&destinationLocationCode={request.destination_code}"
            f"&departureDate={trip.start.isoformat()}"
        )
        options: list[Option] = []
        for offer in data:
            if not isinstance(offer, dict):
                continue
            price_obj = offer.get("price") or {}
            total = _parse_price(price_obj.get("total") if isinstance(price_obj, dict) else None)
            currency = price_obj.get("currency") if isinstance(price_obj, dict) else None
            if total is None or not isinstance(currency, str) or len(currency) != 3:
                continue

            itineraries = offer.get("itineraries") or []
            first_itin = itineraries[0] if isinstance(itineraries, list) and itineraries else {}
            duration_mins = _parse_iso_duration_minutes(
                first_itin.get("duration") if isinstance(first_itin, dict) else None
            )
            segments = first_itin.get("segments") if isinstance(first_itin, dict) else []
            carrier = "Flight"
            if isinstance(segments, list) and segments and isinstance(segments[0], dict):
                code = str(segments[0].get("carrierCode") or "").strip()
                number = str(segments[0].get("number") or "").strip()
                if code:
                    carrier = f"{code} {number}".strip()
            stops = len(segments) - 1 if isinstance(segments, list) and segments else 0
            stop_note = "Direct" if stops == 0 else f"{stops} stop(s)"

            options.append(
                _build_api_option(
                    kind="flight",
                    label=f"{carrier} ({request.origin_code} -> {request.destination_code})",
                    total_price=total,
                    currency=currency.upper(),
                    cancellation="unknown",
                    travel_minutes=duration_mins,
                    location_note=f"Amadeus offer; {stop_note}",
                    source_url=source_url,
                    checked_at=checked_at,
                )
            )
        return options[: request.max_results]

    async def _search_lodging(
        self,
        client: httpx.AsyncClient,
        token: str,
        trip: TripRecord,
        request: OptionSearchRequest,
    ) -> list[Option]:
        if not request.destination_code:
            raise ProviderValidationError(
                "destination_code (3-letter IATA city code) is required for lodging search"
            )

        headers = {"Authorization": f"Bearer {token}"}
        try:
            hotels_resp = await _request_with_retry(
                client,
                "GET",
                f"{self.base_url}/v1/reference-data/locations/hotels/by-city",
                headers=headers,
                params={"cityCode": request.destination_code},
            )
            hotels_resp.raise_for_status()
            hotel_rows = hotels_resp.json().get("data", [])
        except (httpx.HTTPError, ValueError) as exc:
            raise ProviderSearchError("Amadeus hotel directory lookup failed") from exc

        if not isinstance(hotel_rows, list):
            return []

        hotel_ids = [
            row["hotelId"]
            for row in hotel_rows
            if isinstance(row, dict) and isinstance(row.get("hotelId"), str)
        ][: min(20, request.max_results * 4)]

        if not hotel_ids:
            return []

        try:
            offers_resp = await _request_with_retry(
                client,
                "GET",
                f"{self.base_url}/v3/shopping/hotel-offers",
                headers=headers,
                params={
                    "hotelIds": ",".join(hotel_ids),
                    "checkInDate": trip.start.isoformat(),
                    "checkOutDate": trip.end.isoformat(),
                    "adults": str(request.adults),
                    "currency": trip.currency,
                },
            )
            offers_resp.raise_for_status()
            offers_data = offers_resp.json().get("data", [])
        except (httpx.HTTPError, ValueError) as exc:
            raise ProviderSearchError("Amadeus hotel offers search failed") from exc

        if not isinstance(offers_data, list):
            raise ProviderSearchError("Amadeus hotel offers returned invalid data")

        checked_at = datetime.now(UTC)
        source_url = (
            f"{self.base_url}/v3/shopping/hotel-offers"
            f"?cityCode={request.destination_code}"
            f"&checkInDate={trip.start.isoformat()}"
            f"&checkOutDate={trip.end.isoformat()}"
        )
        options: list[Option] = []
        for entry in offers_data:
            if not isinstance(entry, dict):
                continue
            hotel = entry.get("hotel") or {}
            offers = entry.get("offers") or []
            if not isinstance(hotel, dict) or not isinstance(offers, list) or not offers:
                continue
            first_offer = offers[0]
            if not isinstance(first_offer, dict):
                continue
            price_obj = first_offer.get("price") or {}
            total = _parse_price(price_obj.get("total") if isinstance(price_obj, dict) else None)
            currency = price_obj.get("currency") if isinstance(price_obj, dict) else None
            name = hotel.get("name")
            if (
                total is None
                or not isinstance(currency, str)
                or len(currency) != 3
                or not isinstance(name, str)
                or not name.strip()
            ):
                continue

            options.append(
                _build_api_option(
                    kind="lodging",
                    label=name.strip(),
                    total_price=total,
                    currency=currency.upper(),
                    cancellation="unknown",
                    location_note=f"Amadeus hotel ({request.destination_code})",
                    source_url=source_url,
                    checked_at=checked_at,
                )
            )
        return options[: request.max_results]

    async def search(
        self,
        trip: TripRecord,
        request: OptionSearchRequest,
    ) -> OptionSearchResponse:
        cache_key = (
            "amadeus",
            self.base_url,
            request.kind,
            request.origin_code,
            request.destination_code,
            trip.start.isoformat(),
            trip.end.isoformat(),
            request.adults,
            trip.currency,
            request.max_results,
        )
        now = time.monotonic()
        with _cache_lock:
            cached = _search_cache.get(cache_key)
            if cached is not None and cached[1] > now:
                logger.info(
                    json.dumps(
                        {
                            "event": "provider_search_cache_hit",
                            "provider": "amadeus",
                            "kind": request.kind,
                        }
                    )
                )
                return cached[0]

        started = time.monotonic()
        async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
            token = await self._fetch_access_token(client)
            if request.kind == "flight":
                options = await self._search_flights(client, token, trip, request)
            else:
                options = await self._search_lodging(client, token, trip, request)

        result = OptionSearchResponse(provider="amadeus", is_live=True, options=options)
        with _cache_lock:
            if len(_search_cache) >= _SEARCH_CACHE_MAX_ENTRIES:
                expired = [k for k, (_, expires_at) in _search_cache.items() if expires_at <= now]
                for key in expired:
                    _search_cache.pop(key, None)
                if len(_search_cache) >= _SEARCH_CACHE_MAX_ENTRIES:
                    _search_cache.pop(next(iter(_search_cache)), None)
            _search_cache[cache_key] = (result, time.monotonic() + _SEARCH_CACHE_TTL_SECONDS)

        logger.info(
            json.dumps(
                {
                    "event": "provider_search_completed",
                    "provider": "amadeus",
                    "kind": request.kind,
                    "count": len(options),
                    "duration_ms": round((time.monotonic() - started) * 1000, 1),
                }
            )
        )
        return result


def get_option_provider() -> OptionProvider:
    client_id = os.getenv("AMADEUS_CLIENT_ID", "").strip()
    client_secret = os.getenv("AMADEUS_CLIENT_SECRET", "").strip()
    if client_id and client_secret:
        base_url = (
            os.getenv("AMADEUS_BASE_URL", DEFAULT_AMADEUS_BASE_URL).strip()
            or DEFAULT_AMADEUS_BASE_URL
        )
        return AmadeusOptionProvider(
            client_id=client_id,
            client_secret=client_secret,
            base_url=base_url,
        )
    return SandboxOptionProvider()
