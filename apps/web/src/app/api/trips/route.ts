import { NextResponse } from "next/server";
import { TripRequestSchema } from "@waypoint/schemas";
import { proxyApiJson } from "@/lib/api";

export async function GET() {
  return proxyApiJson("/trips");
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ detail: "Invalid JSON request body" }, { status: 400 });
    }
    throw error;
  }

  const parsed = TripRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { detail: parsed.error.issues[0]?.message ?? "Invalid trip request" },
      { status: 422 }
    );
  }

  return proxyApiJson("/trips", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(parsed.data),
  });
}
