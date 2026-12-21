"use client";

import { FormEvent, useState } from "react";
import {
  ItineraryDraftRequestSchema,
  ItineraryDraftResponseSchema,
  type ItineraryDraftResponse,
  type OptionResponse,
  type TripResponse,
} from "@waypoint/schemas";

const fieldClassName =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100";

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

function buildDecisionBriefMarkdown(
  trip: TripResponse,
  draft: ItineraryDraftResponse,
  optionById: Map<string, OptionResponse>
): string {
  const lines: string[] = [
    `# Waypoint Decision Brief: ${trip.destination}`,
    "",
    `- **Dates:** ${trip.start} to ${trip.end}`,
    `- **Budget:** ${trip.currency} ${trip.budget_total.toLocaleString()}`,
    `- **Pace:** ${trip.pace}`,
    `- **Preferences:** ${trip.preferences.length > 0 ? trip.preferences.join(", ") : "None"}`,
    `- **Constraints:** ${trip.constraints.length > 0 ? trip.constraints.join(", ") : "None"}`,
    `- **Draft generator:** ${draft.generator}${draft.model ? ` (${draft.model})` : ""}`,
    "",
    "## Trade-off Summary",
    draft.tradeoff_summary,
    "",
    "## Grounded Options Used",
  ];

  if (draft.selected_option_ids.length === 0) {
    lines.push("- None selected");
  } else {
    for (const optionId of draft.selected_option_ids) {
      const opt = optionById.get(optionId);
      if (opt) {
        lines.push(
          `- **${opt.kind}**: ${opt.label} — ${opt.currency} ${opt.total_price.toLocaleString()} (${opt.cancellation}, ${opt.origin}, checked ${opt.checked_at}) [Source](${opt.source_url})`
        );
      } else {
        lines.push(`- Option ${optionId} (removed)`);
      }
    }
  }

  lines.push("", "## Day-by-Day Itinerary");
  for (const day of draft.days) {
    lines.push("", `### Day ${day.day}`);
    for (const item of day.plan) {
      lines.push(`- ${item}`);
    }
    if (day.assumptions.length > 0) {
      lines.push("", "**Assumptions:**");
      for (const assumption of day.assumptions) {
        lines.push(`- **${assumption.label}:** ${assumption.detail}`);
      }
    }
  }

  return lines.join("\n") + "\n";
}

export function TripItinerarySection({
  trip,
  options,
  selectedOptions,
  initialItineraries,
  initialLoadError,
}: {
  trip: TripResponse;
  options: OptionResponse[];
  selectedOptions: OptionResponse[];
  initialItineraries: ItineraryDraftResponse[];
  initialLoadError: boolean;
}) {
  const [itineraries, setItineraries] =
    useState<ItineraryDraftResponse[]>(initialItineraries);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(
    initialItineraries[0]?.id ?? null
  );
  const [notes, setNotes] = useState("");
  const [isDrafting, setIsDrafting] = useState(false);
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [error, setError] = useState<string | null>(
    initialLoadError
      ? "Could not load saved itinerary drafts from the API."
      : null
  );

  const activeDraft =
    itineraries.find((draft) => draft.id === activeDraftId) ??
    itineraries[0] ??
    null;

  const optionById = new Map(options.map((option) => [option.id, option]));

  async function draftItinerary(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const payload = {
      selected_option_ids: selectedOptions.map((option) => option.id),
      ...(notes.trim() !== "" ? { notes: notes.trim() } : {}),
    };

    const parsedRequest = ItineraryDraftRequestSchema.safeParse(payload);
    if (!parsedRequest.success) {
      setError(
        parsedRequest.error.issues[0]?.message ??
          "Check your draft notes and selected options."
      );
      return;
    }

    setIsDrafting(true);
    try {
      const response = await fetch(`/api/trips/${trip.id}/itineraries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsedRequest.data),
      });
      const responseBody: unknown = await response.json();

      if (!response.ok) {
        setError(errorDetail(responseBody) ?? "Could not draft itinerary.");
        return;
      }

      const parsedResponse =
        ItineraryDraftResponseSchema.safeParse(responseBody);
      if (!parsedResponse.success) {
        setError("The API returned an invalid itinerary draft.");
        return;
      }

      const created = parsedResponse.data;
      setItineraries((current) => [created, ...current]);
      setActiveDraftId(created.id);
      setNotes("");
    } catch (draftError) {
      console.error("Itinerary draft request failed", draftError);
      setError("Could not reach the trip service to draft an itinerary.");
    } finally {
      setIsDrafting(false);
    }
  }

  async function removeDraft(draftId: string) {
    setError(null);
    setDeletingDraftId(draftId);
    try {
      const response = await fetch(
        `/api/trips/${trip.id}/itineraries/${draftId}`,
        { method: "DELETE" }
      );
      if (!response.ok) {
        const body: unknown = await response.json();
        setError(errorDetail(body) ?? "Could not remove the itinerary draft.");
        return;
      }
      const next = itineraries.filter((item) => item.id !== draftId);
      setItineraries(next);
      if (activeDraftId === draftId) {
        setActiveDraftId(next[0]?.id ?? null);
      }
    } catch (deleteError) {
      console.error("Itinerary draft deletion failed", deleteError);
      setError("Could not reach the trip service to delete the draft.");
    } finally {
      setDeletingDraftId(null);
    }
  }

  function downloadMarkdown(draft: ItineraryDraftResponse) {
    const markdown = buildDecisionBriefMarkdown(trip, draft, optionById);
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const slug = trip.destination
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `waypoint-${slug || "trip"}-brief.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function copyMarkdown(draft: ItineraryDraftResponse) {
    const markdown = buildDecisionBriefMarkdown(trip, draft, optionById);
    try {
      await navigator.clipboard.writeText(markdown);
      setCopiedBrief(true);
      setTimeout(() => setCopiedBrief(false), 2000);
    } catch {
      downloadMarkdown(draft);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Itinerary draft
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Draft a day-by-day plan and explicit assumptions grounded in the
            selected flight and lodging options above.
          </p>
        </div>
        <span className="text-xs font-medium text-slate-500">
          {itineraries.length} saved{" "}
          {itineraries.length === 1 ? "draft" : "drafts"}
        </span>
      </div>

      <form className="mt-5 space-y-4" onSubmit={draftItinerary}>
        <div className="rounded-xl border border-slate-100 bg-slate-50 p-4 text-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Grounded options included in next draft
          </p>
          {selectedOptions.length > 0 ? (
            <ul className="mt-2 space-y-1 text-slate-700">
              {selectedOptions.map((option) => (
                <li key={option.id}>
                  <span className="font-medium capitalize">{option.kind}:</span>{" "}
                  {option.label} ({option.currency}{" "}
                  {option.total_price.toLocaleString()})
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-slate-600">
              No options selected yet. You can still draft an itinerary now and
              refine it after adding verified quotes.
            </p>
          )}
        </div>

        <div>
          <label className="text-sm font-medium" htmlFor="draft-notes">
            Focus notes (optional)
          </label>
          <input
            className={fieldClassName}
            id="draft-notes"
            maxLength={500}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="e.g. Prioritize sunrise fort visits, keep evenings unscheduled"
            value={notes}
          />
        </div>

        {error && (
          <p
            className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800"
            role="alert"
          >
            {error}
          </p>
        )}

        <button
          className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={isDrafting}
          type="submit"
        >
          {isDrafting
            ? "Drafting itinerary..."
            : itineraries.length > 0
              ? "Draft new version"
              : "Draft itinerary"}
        </button>
      </form>

      {activeDraft && (
        <div className="mt-8 space-y-6 border-t border-slate-100 pt-6">
          {itineraries.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Saved drafts:
              </span>
              {itineraries.map((draft, index) => {
                const isActive = draft.id === activeDraft.id;
                return (
                  <button
                    key={draft.id}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                      isActive
                        ? "bg-blue-700 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                    onClick={() => setActiveDraftId(draft.id)}
                    type="button"
                  >
                    v{itineraries.length - index} &middot;{" "}
                    {new Date(draft.created_at).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </button>
                );
              })}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  activeDraft.generator === "nvidia_nim"
                    ? "bg-emerald-50 text-emerald-800"
                    : "bg-amber-50 text-amber-800"
                }`}
              >
                {activeDraft.generator === "nvidia_nim"
                  ? `NVIDIA NIM${activeDraft.model ? ` · ${activeDraft.model}` : ""}`
                  : "Fallback baseline"}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs text-slate-500">
                  Drafted {new Date(activeDraft.created_at).toLocaleString()}
                </span>
                <button
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  onClick={() => void copyMarkdown(activeDraft)}
                  type="button"
                >
                  {copiedBrief ? "Copied!" : "Copy brief"}
                </button>
                <button
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  onClick={() => downloadMarkdown(activeDraft)}
                  type="button"
                >
                  Export .md
                </button>
                <button
                  className="text-xs font-medium text-red-700 hover:text-red-800 disabled:opacity-50"
                  disabled={deletingDraftId === activeDraft.id}
                  onClick={() => void removeDraft(activeDraft.id)}
                  type="button"
                >
                  {deletingDraftId === activeDraft.id ? "Deleting..." : "Delete draft"}
                </button>
              </div>
            </div>

            <p className="mt-3 text-sm leading-6 text-slate-800">
              {activeDraft.tradeoff_summary}
            </p>

            {activeDraft.selected_option_ids.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {activeDraft.selected_option_ids.map((optionId) => {
                  const linked = optionById.get(optionId);
                  return linked ? (
                    <a
                      key={optionId}
                      className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-blue-700 hover:border-blue-300"
                      href={linked.source_url}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      {linked.kind}: {linked.label} ({linked.currency}{" "}
                      {linked.total_price.toLocaleString()})
                    </a>
                  ) : (
                    <span
                      key={optionId}
                      className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-500"
                    >
                      Option {optionId.slice(0, 8)} (removed)
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-4">
            {activeDraft.days.map((day) => (
              <article
                key={day.day}
                className="rounded-xl border border-slate-200 p-4"
              >
                <h3 className="text-sm font-semibold uppercase tracking-wide text-blue-700">
                  Day {day.day}
                </h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-slate-800">
                  {day.plan.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>

                {day.assumptions.length > 0 && (
                  <div className="mt-4 border-t border-slate-100 pt-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Assumptions
                    </p>
                    <dl className="mt-2 space-y-1.5 text-xs text-slate-600">
                      {day.assumptions.map((assumption, idx) => (
                        <div key={idx} className="flex flex-wrap gap-1">
                          <dt className="font-semibold text-slate-700">
                            {assumption.label}:
                          </dt>
                          <dd>{assumption.detail}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
