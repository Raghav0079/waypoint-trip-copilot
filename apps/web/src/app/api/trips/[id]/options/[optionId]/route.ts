import { NextResponse } from "next/server";
import { TripIdSchema } from "@waypoint/schemas";
import { proxyApiJson } from "@/lib/api";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; optionId: string }> }
) {
  const { id, optionId } = await context.params;
  if (
    !TripIdSchema.safeParse(id).success ||
    !TripIdSchema.safeParse(optionId).success
  ) {
    return NextResponse.json(
      { detail: "Invalid trip or option ID" },
      { status: 422 }
    );
  }

  return proxyApiJson(`/trips/${id}/options/${optionId}`, {
    method: "DELETE",
  });
}
