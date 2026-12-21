import { NextResponse } from "next/server";
import { OptionSchema, TripIdSchema } from "@waypoint/schemas";
import { proxyApiJson } from "@/lib/api";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!TripIdSchema.safeParse(id).success) {
    return NextResponse.json({ detail: "Invalid trip ID" }, { status: 422 });
  }

  return proxyApiJson(`/trips/${id}/options`);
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
      return NextResponse.json({ detail: "Invalid JSON request body" }, { status: 400 });
    }
    throw error;
  }

  const parsed = OptionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { detail: parsed.error.issues[0]?.message ?? "Invalid trip option" },
      { status: 422 }
    );
  }

  return proxyApiJson(`/trips/${id}/options`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(parsed.data),
  });
}
