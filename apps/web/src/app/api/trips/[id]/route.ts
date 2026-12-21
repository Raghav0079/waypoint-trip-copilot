import { NextResponse } from "next/server";
import { TripIdSchema } from "@waypoint/schemas";
import { proxyApiJson } from "@/lib/api";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!TripIdSchema.safeParse(id).success) {
    return NextResponse.json({ detail: "Invalid trip ID" }, { status: 422 });
  }

  return proxyApiJson(`/trips/${id}`);
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!TripIdSchema.safeParse(id).success) {
    return NextResponse.json({ detail: "Invalid trip ID" }, { status: 422 });
  }

  return proxyApiJson(`/trips/${id}`, {
    method: "DELETE",
  });
}
