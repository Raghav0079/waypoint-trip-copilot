import { NextResponse } from "next/server";
import {
  ItineraryDraftListSchema,
  OptionListSchema,
  TripIdSchema,
  TripResponseSchema,
  type ItineraryDraftResponse,
  type OptionResponse,
  type TripResponse,
} from "@waypoint/schemas";

export function getWaypointApiUrl(): string {
  if (process.env.WAYPOINT_API_URL) {
    return process.env.WAYPOINT_API_URL;
  }
  if (process.env.WAYPOINT_API_HOST) {
    return process.env.WAYPOINT_API_HOST.includes("://")
      ? process.env.WAYPOINT_API_HOST
      : `https://${process.env.WAYPOINT_API_HOST}`;
  }
  return "http://127.0.0.1:8000";
}

function buildApiHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  const internalToken = process.env.WAYPOINT_INTERNAL_TOKEN?.trim();
  if (internalToken) {
    headers.set("X-Waypoint-Token", internalToken);
  }
  return headers;
}

export async function proxyApiJson(
  path: string,
  init?: RequestInit
): Promise<NextResponse> {
  try {
    const response = await fetch(`${getWaypointApiUrl()}${path}`, {
      ...init,
      headers: buildApiHeaders(init?.headers),
      cache: "no-store",
    });
    if (response.status === 204) {
      return new NextResponse(null, { status: 204 });
    }
    const responseBody: unknown = await response.json();
    return NextResponse.json(responseBody, { status: response.status });
  } catch (error) {
    console.error(`Could not reach the Waypoint API for ${path}`, error);
    return NextResponse.json(
      { detail: "Trip service is unavailable" },
      { status: 503 }
    );
  }
}

export type FetchTripResult =
  | { kind: "ok"; trip: TripResponse }
  | { kind: "not_found" }
  | { kind: "unavailable"; message: string };

export async function fetchTripById(tripId: string): Promise<FetchTripResult> {
  if (!TripIdSchema.safeParse(tripId).success) {
    return { kind: "not_found" };
  }

  try {
    const response = await fetch(`${getWaypointApiUrl()}/trips/${tripId}`, {
      headers: buildApiHeaders(),
      cache: "no-store",
    });
    if (response.status === 404) {
      return { kind: "not_found" };
    }

    const responseBody: unknown = await response.json();
    if (!response.ok) {
      const detail =
        typeof responseBody === "object" &&
        responseBody !== null &&
        "detail" in responseBody &&
        typeof responseBody.detail === "string"
          ? responseBody.detail
          : "The trip request could not be loaded.";
      return { kind: "unavailable", message: detail };
    }

    const parsed = TripResponseSchema.safeParse(responseBody);
    if (!parsed.success) {
      return {
        kind: "unavailable",
        message: "The API returned an invalid trip response.",
      };
    }

    return { kind: "ok", trip: parsed.data };
  } catch (error) {
    console.error(`Could not load trip ${tripId}`, error);
    return {
      kind: "unavailable",
      message: "Could not reach the trip service. Check that the API is running.",
    };
  }
}

export async function fetchTripOptions(
  tripId: string
): Promise<OptionResponse[] | null> {
  if (!TripIdSchema.safeParse(tripId).success) {
    return null;
  }

  try {
    const response = await fetch(`${getWaypointApiUrl()}/trips/${tripId}/options`, {
      headers: buildApiHeaders(),
      cache: "no-store",
    });
    if (!response.ok) {
      return null;
    }
    const responseBody: unknown = await response.json();
    const parsed = OptionListSchema.safeParse(responseBody);
    return parsed.success ? parsed.data : null;
  } catch (error) {
    console.error(`Could not load options for trip ${tripId}`, error);
    return null;
  }
}

export async function fetchTripItineraries(
  tripId: string
): Promise<ItineraryDraftResponse[] | null> {
  if (!TripIdSchema.safeParse(tripId).success) {
    return null;
  }

  try {
    const response = await fetch(
      `${getWaypointApiUrl()}/trips/${tripId}/itineraries`,
      { headers: buildApiHeaders(), cache: "no-store" }
    );
    if (!response.ok) {
      return null;
    }
    const responseBody: unknown = await response.json();
    const parsed = ItineraryDraftListSchema.safeParse(responseBody);
    return parsed.success ? parsed.data : null;
  } catch (error) {
    console.error(`Could not load itineraries for trip ${tripId}`, error);
    return null;
  }
}
