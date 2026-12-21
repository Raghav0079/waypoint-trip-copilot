import { NextResponse } from "next/server";
import { ItineraryDraftRequestSchema, TripIdSchema } from "@waypoint/schemas";
import { proxyApiJson } from "@/lib/api";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!TripIdSchema.safeParse(id).success) {
    return NextResponse.json({ detail: "Invalid trip ID" }, { status: 422 });
  }

  return proxyApiJson(`/trips/${id}/itineraries`);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!TripIdSchema.safeParse(id).success) {
    return NextResponse.json({ detail: "Invalid trip ID" }, { status: 422 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json(
        { detail: "Invalid JSON request body" },
        { status: 400 }
      );
    }
    throw error;
  }

  const parsed = ItineraryDraftRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { detail: parsed.error.issues[0]?.message ?? "Invalid itinerary request" },
      { status: 422 }
    );
  }

  return proxyApiJson(`/trips/${id}/itineraries`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(parsed.data),
  });
}
