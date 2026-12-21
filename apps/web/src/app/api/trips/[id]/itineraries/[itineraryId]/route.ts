import { NextResponse } from "next/server";
import { TripIdSchema } from "@waypoint/schemas";
import { proxyApiJson } from "@/lib/api";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; itineraryId: string }> }
) {
  const { id, itineraryId } = await context.params;
  if (
    !TripIdSchema.safeParse(id).success ||
    !TripIdSchema.safeParse(itineraryId).success
  ) {
    return NextResponse.json(
      { detail: "Invalid trip or itinerary ID" },
      { status: 422 }
    );
  }

  return proxyApiJson(`/trips/${id}/itineraries/${itineraryId}`, {
    method: "DELETE",
  });
}
