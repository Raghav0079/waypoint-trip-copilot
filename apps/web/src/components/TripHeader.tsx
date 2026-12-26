"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import {
  TripResponseSchema,
  TripUpdateSchema,
  type TripResponse,
} from "@waypoint/schemas";
import { DeleteTripButton } from "@/components/DeleteTripButton";

const fieldClassName =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100";

function parseList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function errorDetail(value: unknown): string | undefined {
  if (
    typeof value === "object" &&
    value !== null &&
    "detail" in value &&
    typeof value.detail === "string"
  ) {
    return value.detail;
  }
  return undefined;
}

export function TripHeader({ trip }: { trip: TripResponse }) {
  const router = useRouter();
  const [isEditing, setIsEditing] = useState(false);
  const [destination, setDestination] = useState(trip.destination);
  const [start, setStart] = useState(trip.start);
  const [end, setEnd] = useState(trip.end);
  const [budgetTotal, setBudgetTotal] = useState(String(trip.budget_total));
  const [currency, setCurrency] = useState(trip.currency);
  const [pace, setPace] = useState<TripResponse["pace"]>(trip.pace);
  const [preferences, setPreferences] = useState(trip.preferences.join(", "));
  const [constraints, setConstraints] = useState(trip.constraints.join(", "));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openEditor() {
    setDestination(trip.destination);
    setStart(trip.start);
    setEnd(trip.end);
    setBudgetTotal(String(trip.budget_total));
    setCurrency(trip.currency);
    setPace(trip.pace);
    setPreferences(trip.preferences.join(", "));
    setConstraints(trip.constraints.join(", "));
    setError(null);
    setIsEditing(true);
  }

  async function saveTrip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const parsed = TripUpdateSchema.safeParse({
      destination,
      start,
      end,
      budget_total: Number(budgetTotal),
      currency: currency.trim().toUpperCase(),
      pace,
      preferences: parseList(preferences),
      constraints: parseList(constraints),
    });
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.message ?? "Check your updated trip details."
      );
      return;
    }

    setIsSaving(true);
    try {
      const response = await fetch(`/api/trips/${trip.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError(errorDetail(body) ?? "Could not update trip.");
        return;
      }
      if (!TripResponseSchema.safeParse(body).success) {
        setError("The API returned an invalid trip response.");
        return;
      }
      setIsEditing(false);
      router.refresh();
    } catch {
      setError("Could not reach the trip service.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <header className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-700">
            Trip workspace
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
            {trip.destination}
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            {trip.start} to {trip.end}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium capitalize text-slate-700">
            {trip.pace} pace
          </span>
          {!isEditing && (
            <button
              className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
              onClick={openEditor}
              type="button"
            >
              Edit trip
            </button>
          )}
          <DeleteTripButton tripId={trip.id} />
        </div>
      </div>

      {isEditing ? (
        <form
          className="mt-6 space-y-4 border-t border-slate-100 pt-6"
          onSubmit={(event) => void saveTrip(event)}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="text-sm font-medium" htmlFor="edit-destination">
                Destination
              </label>
              <input
                className={fieldClassName}
                id="edit-destination"
                maxLength={200}
                onChange={(event) => setDestination(event.target.value)}
                required
                value={destination}
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="edit-pace">
                Pace
              </label>
              <select
                className={fieldClassName}
                id="edit-pace"
                onChange={(event) => {
                  const value = event.target.value;
                  if (
                    value === "relaxed" ||
                    value === "balanced" ||
                    value === "packed"
                  ) {
                    setPace(value);
                  }
                }}
                value={pace}
              >
                <option value="relaxed">Relaxed</option>
                <option value="balanced">Balanced</option>
                <option value="packed">Packed</option>
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <label className="text-sm font-medium" htmlFor="edit-start">
                Start date
              </label>
              <input
                className={fieldClassName}
                id="edit-start"
                onChange={(event) => setStart(event.target.value)}
                required
                type="date"
                value={start}
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="edit-end">
                End date
              </label>
              <input
                className={fieldClassName}
                id="edit-end"
                onChange={(event) => setEnd(event.target.value)}
                required
                type="date"
                value={end}
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="edit-budget">
                Total budget
              </label>
              <input
                className={fieldClassName}
                id="edit-budget"
                min="0"
                onChange={(event) => setBudgetTotal(event.target.value)}
                required
                step="0.01"
                type="number"
                value={budgetTotal}
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="edit-currency">
                Currency
              </label>
              <input
                autoCapitalize="characters"
                className={fieldClassName}
                id="edit-currency"
                maxLength={3}
                minLength={3}
                onChange={(event) => setCurrency(event.target.value)}
                required
                value={currency}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="text-sm font-medium" htmlFor="edit-preferences">
                Preferences (comma-separated)
              </label>
              <input
                className={fieldClassName}
                id="edit-preferences"
                onChange={(event) => setPreferences(event.target.value)}
                value={preferences}
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="edit-constraints">
                Constraints (comma-separated)
              </label>
              <input
                className={fieldClassName}
                id="edit-constraints"
                onChange={(event) => setConstraints(event.target.value)}
                value={constraints}
              />
            </div>
          </div>

          {error && (
            <p
              className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800"
              role="alert"
            >
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:opacity-60"
              disabled={isSaving}
              type="submit"
            >
              {isSaving ? "Saving..." : "Save changes"}
            </button>
            <button
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              onClick={() => {
                setIsEditing(false);
                setError(null);
              }}
              type="button"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <dl className="mt-6 grid gap-4 border-t border-slate-100 pt-6 sm:grid-cols-3">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Total budget
            </dt>
            <dd className="mt-1 text-lg font-semibold text-slate-900">
              {trip.currency} {trip.budget_total.toLocaleString()}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Preferences
            </dt>
            <dd className="mt-1 text-sm text-slate-700">
              {trip.preferences.length > 0
                ? trip.preferences.join(", ")
                : "None specified"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Constraints
            </dt>
            <dd className="mt-1 text-sm text-slate-700">
              {trip.constraints.length > 0
                ? trip.constraints.join(", ")
                : "None specified"}
            </dd>
          </div>
        </dl>
      )}

      <p className="mt-6 text-xs text-slate-400">
        Trip ID: {trip.id} &middot; Saved {trip.created_at}
      </p>
    </header>
  );
}
