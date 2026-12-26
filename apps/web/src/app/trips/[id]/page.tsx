import Link from "next/link";
import { notFound } from "next/navigation";
import { TripHeader } from "@/components/TripHeader";
import { TripOptionsWorkspace } from "@/components/TripOptionsWorkspace";
import {
  fetchTripById,
  fetchTripItineraries,
  fetchTripOptions,
} from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function TripWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [result, initialOptions, initialItineraries] = await Promise.all([
    fetchTripById(id),
    fetchTripOptions(id),
    fetchTripItineraries(id),
  ]);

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
  const renderedAtIso = new Date().toISOString();

  return (
    <main className="mx-auto min-h-screen max-w-4xl px-6 py-12 sm:py-16">
      <Link
        className="text-sm font-medium text-blue-700 hover:text-blue-800"
        href="/"
      >
        &larr; Back to trip planner
      </Link>

      <TripHeader trip={trip} />

      <TripOptionsWorkspace
        initialItineraries={initialItineraries ?? []}
        initialItinerariesLoadError={initialItineraries === null}
        initialLoadError={initialOptions === null}
        initialOptions={initialOptions ?? []}
        renderedAtIso={renderedAtIso}
        trip={trip}
      />
    </main>
  );
}
