import { NextResponse } from "next/server";
import { TripRequestSchema } from "@waypoint/schemas";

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

  const apiUrl = process.env.WAYPOINT_API_URL ?? "http://127.0.0.1:8000";
  try {
    const response = await fetch(`${apiUrl}/trips`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed.data),
      cache: "no-store",
    });
    const responseBody: unknown = await response.json();
    return NextResponse.json(responseBody, { status: response.status });
  } catch (error) {
    console.error("Could not reach the Waypoint API", error);
    return NextResponse.json({ detail: "Trip service is unavailable" }, { status: 503 });
  }
}
