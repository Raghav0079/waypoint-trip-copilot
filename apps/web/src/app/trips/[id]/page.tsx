import Link from "next/link";
import { notFound } from "next/navigation";
import { fetchTripById } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function TripWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await fetchTripById(id);

  if (result.kind === "not_found") {
    notFound();
  }

  if (result.kind === "unavailable") {
    return (
      <main className="mx-auto min-h-screen max-w-4xl px-6 py-12 sm:py-16">
        <Link
          className="text-sm font-medium text-blue-700 hover:text-blue-800"
          href="/"
        >
          &larr; Back to trip planner
        </Link>
        <div
          className="mt-6 rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-900"
          role="alert"
        >
          {result.message}
        </div>
      </main>
    );
  }

  const { trip } = result;

  return (
    <main className="mx-auto min-h-screen max-w-4xl px-6 py-12 sm:py-16">
      <Link
        className="text-sm font-medium text-blue-700 hover:text-blue-800"
        href="/"
      >
        &larr; Back to trip planner
      </Link>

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
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium capitalize text-slate-700">
            {trip.pace} pace
          </span>
        </div>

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

        <p className="mt-6 text-xs text-slate-400">
          Trip ID: {trip.id} &middot; Saved {trip.created_at}
        </p>
      </header>

      <section className="mt-8 grid gap-6 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">
            Options &amp; trade-offs
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            No flight or lodging options added yet. Verified options with
            source links and checked timestamps will appear here for budget and
            cancellation comparison.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">
            Itinerary draft
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Request saved to PostgreSQL. Day-by-day itinerary drafting and
            explicit assumptions come next once options are ready.
          </p>
        </div>
      </section>
    </main>
  );
}
