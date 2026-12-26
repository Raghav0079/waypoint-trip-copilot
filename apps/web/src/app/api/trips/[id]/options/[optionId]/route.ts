import { NextResponse } from "next/server";
import { OptionUpdateSchema, TripIdSchema } from "@waypoint/schemas";
import { proxyApiJson } from "@/lib/api";

export async function PATCH(
  request: Request,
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = OptionUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { detail: parsed.error.issues[0]?.message ?? "Invalid option update" },
      { status: 422 }
    );
  }

  return proxyApiJson(`/trips/${id}/options/${optionId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(parsed.data),
  });
}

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
