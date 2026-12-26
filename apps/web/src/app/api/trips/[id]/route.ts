import { NextResponse } from "next/server";
import { TripIdSchema, TripUpdateSchema } from "@waypoint/schemas";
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

export async function PATCH(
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
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = TripUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { detail: parsed.error.issues[0]?.message ?? "Invalid trip update" },
      { status: 422 }
    );
  }

  return proxyApiJson(`/trips/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(parsed.data),
  });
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
