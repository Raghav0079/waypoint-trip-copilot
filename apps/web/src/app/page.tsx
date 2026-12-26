"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import {
  TripListSchema,
  TripRequestSchema,
  TripResponseSchema,
  type TripResponse,
} from "@waypoint/schemas";

const paces = [
  { value: "relaxed", label: "Relaxed" },
  { value: "balanced", label: "Balanced" },
  { value: "packed", label: "Packed" },
] as const;

function isPace(value: string): value is (typeof paces)[number]["value"] {
  return paces.some((option) => option.value === value);
}

const fieldClassName =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-900 shadow-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100";

function splitList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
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

export default function Home() {
  const router = useRouter();
  const [destination, setDestination] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [budgetTotal, setBudgetTotal] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [pace, setPace] = useState<(typeof paces)[number]["value"]>("balanced");
  const [preferences, setPreferences] = useState("");
  const [constraints, setConstraints] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedTrip, setSavedTrip] = useState<TripResponse | null>(null);
  const [recentTrips, setRecentTrips] = useState<TripResponse[]>([]);
  const [tripsStatus, setTripsStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [slowWakeup, setSlowWakeup] = useState(false);

  useEffect(() => {
    let active = true;
    const wakeupTimer = setTimeout(() => {
      if (active) setSlowWakeup(true);
    }, 3000);

    async function loadTrips() {
      try {
        const response = await fetch("/api/trips", { cache: "no-store" });
        if (!response.ok) {
          if (active) setTripsStatus("unavailable");
          return;
        }
        const body: unknown = await response.json();
        const parsed = TripListSchema.safeParse(body);
        if (!parsed.success) {
          if (active) setTripsStatus("unavailable");
          return;
        }
        if (active) {
          setRecentTrips(parsed.data);
          setTripsStatus("ready");
        }
      } catch {
        if (active) setTripsStatus("unavailable");
      } finally {
        clearTimeout(wakeupTimer);
        if (active) setSlowWakeup(false);
      }
    }

    void loadTrips();
    return () => {
      active = false;
      clearTimeout(wakeupTimer);
    };
  }, []);

  async function submitTrip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSavedTrip(null);

    const request = TripRequestSchema.safeParse({
      destination,
      start,
      end,
      budget_total: Number(budgetTotal),
      currency: currency.toUpperCase(),
      pace,
      preferences: splitList(preferences),
      constraints: splitList(constraints),
    });

    if (!request.success) {
      setError(request.error.issues[0]?.message ?? "Check the trip details and try again.");
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch("/api/trips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.data),
      });
      const responseBody: unknown = await response.json();

      if (!response.ok) {
        setError(errorDetail(responseBody) ?? "The trip request could not be saved.");
        return;
      }

      const result = TripResponseSchema.safeParse(responseBody);
      if (!result.success) {
        setError("The API returned an invalid trip response.");
        return;
      }

      setSavedTrip(result.data);
      setRecentTrips((current) => [result.data, ...current]);
      router.push(`/trips/${result.data.id}`);
    } catch (submissionError) {
      console.error("Trip request submission failed", submissionError);
      setError("Could not reach the trip service. Check that the API is running.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-4xl px-6 py-12 sm:py-16">
      <header className="mb-10">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-blue-700">
          Waypoint
        </p>
        <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">
          Make your next trip decision with confidence.
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-8 text-slate-600">
          Tell us what matters. Waypoint will help you compare options while
          leaving every booking decision in your hands.
        </p>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h2 className="text-xl font-semibold">Plan a trip</h2>
        <p className="mt-1 text-sm text-slate-600">
          Your trip request is saved before itinerary drafting begins.
        </p>

        <form className="mt-6 space-y-5" onSubmit={submitTrip}>
          <div>
            <label className="text-sm font-medium" htmlFor="destination">
              Destination
            </label>
            <input
              autoComplete="address-level2"
              className={fieldClassName}
              id="destination"
              maxLength={200}
              onChange={(event) => setDestination(event.target.value)}
              placeholder="e.g. Jaipur, India"
              required
              value={destination}
            />
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label className="text-sm font-medium" htmlFor="start">
                Start date
              </label>
              <input
                className={fieldClassName}
                id="start"
                onChange={(event) => setStart(event.target.value)}
                required
                type="date"
                value={start}
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="end">
                End date
              </label>
              <input
                className={fieldClassName}
                id="end"
                min={start || undefined}
                onChange={(event) => setEnd(event.target.value)}
                required
                type="date"
                value={end}
              />
            </div>
          </div>

          <div className="grid gap-5 sm:grid-cols-[2fr_1fr_1fr]">
            <div>
              <label className="text-sm font-medium" htmlFor="budget">
                Total budget
              </label>
              <input
                className={fieldClassName}
                id="budget"
                min="0"
                onChange={(event) => setBudgetTotal(event.target.value)}
                placeholder="25000"
                required
                step="0.0001"
                type="number"
                value={budgetTotal}
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="currency">
                Currency
              </label>
              <input
                autoCapitalize="characters"
                className={fieldClassName}
                id="currency"
                maxLength={3}
                minLength={3}
                onChange={(event) => setCurrency(event.target.value)}
                required
                value={currency}
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="pace">
                Pace
              </label>
              <select
                className={fieldClassName}
                id="pace"
                onChange={(event) => {
                  if (isPace(event.target.value)) {
                    setPace(event.target.value);
                  }
                }}
                value={pace}
              >
                {paces.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="text-sm font-medium" htmlFor="preferences">
              Preferences
            </label>
            <textarea
              className={fieldClassName}
              id="preferences"
              onChange={(event) => setPreferences(event.target.value)}
              placeholder="e.g. local food, museums, walkable areas"
              rows={2}
              value={preferences}
            />
            <p className="mt-1 text-xs text-slate-500">Separate items with commas.</p>
          </div>

          <div>
            <label className="text-sm font-medium" htmlFor="constraints">
              Constraints
            </label>
            <textarea
              className={fieldClassName}
              id="constraints"
              onChange={(event) => setConstraints(event.target.value)}
              placeholder="e.g. vegetarian meals, avoid overnight travel"
              rows={2}
              value={constraints}
            />
            <p className="mt-1 text-xs text-slate-500">Separate items with commas.</p>
          </div>

          {error && (
            <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
              {error}
            </p>
          )}

          {savedTrip && (
            <div
              className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-900"
              role="status"
            >
              Trip request saved for {savedTrip.destination} ({savedTrip.start} to{" "}
              {savedTrip.end}). Itinerary drafting is the next step.
            </div>
          )}

          <button
            className="rounded-lg bg-blue-700 px-5 py-3 font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
            disabled={isSubmitting}
            type="submit"
          >
            {isSubmitting ? "Saving trip..." : "Save trip request"}
          </button>
        </form>
      </section>

      <section className="mt-10 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h2 className="text-xl font-semibold">Saved trips</h2>
        {tripsStatus === "loading" && (
          <p className="mt-3 text-sm text-slate-500">
            {slowWakeup
              ? "Waking up the API (free-tier cold starts can take 30–60 seconds)..."
              : "Loading saved trips..."}
          </p>
        )}
        {tripsStatus === "unavailable" && (
          <p className="mt-3 text-sm text-slate-500">
            Saved trips are unavailable while the API or database is offline.
          </p>
        )}
        {tripsStatus === "ready" && recentTrips.length === 0 && (
          <p className="mt-3 text-sm text-slate-500">
            No trip requests saved yet. Create one above to open its workspace.
          </p>
        )}
        {recentTrips.length > 0 && (
          <ul className="mt-4 divide-y divide-slate-100">
            {recentTrips.map((trip) => (
              <li key={trip.id} className="py-3 first:pt-0 last:pb-0">
                <Link
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg p-2 transition hover:bg-slate-50"
                  href={`/trips/${trip.id}`}
                >
                  <div>
                    <p className="font-medium text-slate-900">{trip.destination}</p>
                    <p className="text-sm text-slate-500">
                      {trip.start} to {trip.end} &middot;{" "}
                      <span className="capitalize">{trip.pace}</span>
                    </p>
                  </div>
                  <span className="text-sm font-medium text-blue-700">
                    {trip.currency} {trip.budget_total.toLocaleString()} &rarr;
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
