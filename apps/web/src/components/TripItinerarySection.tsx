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

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function addDaysIso(isoDate: string, daysToAdd: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + daysToAdd));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}${pad(dt.getUTCMonth() + 1)}${pad(dt.getUTCDate())}`;
}

function buildIcsCalendar(
  trip: TripResponse,
  draft: ItineraryDraftResponse
): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Waypoint Trip Copilot//EN",
    "CALSCALE:GREGORIAN",
  ];

  for (const day of draft.days) {
    const startCompact = addDaysIso(trip.start, day.day - 1);
    const endCompact = addDaysIso(trip.start, day.day);
    const descriptionParts = [...day.plan];
    if (day.assumptions.length > 0) {
      descriptionParts.push(
        "Assumptions: " +
          day.assumptions.map((a) => `${a.label}: ${a.detail}`).join("; ")
      );
    }
    lines.push(
      "BEGIN:VEVENT",
      `UID:waypoint-${trip.id}-day-${day.day}-${draft.id}@waypoint.local`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${startCompact}`,
      `DTEND;VALUE=DATE:${endCompact}`,
      `SUMMARY:${escapeIcsText(`${trip.destination} - Day ${day.day}`)}`,
      `DESCRIPTION:${escapeIcsText(descriptionParts.join("\n"))}`,
      "END:VEVENT"
    );
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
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
  const [refineParentId, setRefineParentId] = useState<string | null>(null);
  const [isDrafting, setIsDrafting] = useState(false);
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [compareDraftId, setCompareDraftId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    initialLoadError
      ? "Could not load saved itinerary drafts from the API."
      : null
  );

  const activeDraft =
    itineraries.find((draft) => draft.id === activeDraftId) ??
    itineraries[0] ??
    null;

  const compareDraft =
    compareDraftId && activeDraft && compareDraftId !== activeDraft.id
      ? (itineraries.find((draft) => draft.id === compareDraftId) ?? null)
      : null;

  const optionById = new Map(options.map((option) => [option.id, option]));

  const diffSummary =
    activeDraft && compareDraft
      ? (() => {
          const baseOptions = new Set(compareDraft.selected_option_ids);
          const nextOptions = new Set(activeDraft.selected_option_ids);
          const addedOptionIds = activeDraft.selected_option_ids.filter(
            (id) => !baseOptions.has(id)
          );
          const removedOptionIds = compareDraft.selected_option_ids.filter(
            (id) => !nextOptions.has(id)
          );
          const dayNumbers = Array.from(
            new Set([
              ...compareDraft.days.map((day) => day.day),
              ...activeDraft.days.map((day) => day.day),
            ])
          ).sort((a, b) => a - b);
          const days = dayNumbers
            .map((dayNum) => {
              const basePlan =
                compareDraft.days.find((day) => day.day === dayNum)?.plan ?? [];
              const nextPlan =
                activeDraft.days.find((day) => day.day === dayNum)?.plan ?? [];
              const baseSet = new Set(basePlan);
              const nextSet = new Set(nextPlan);
              const added = nextPlan.filter((line) => !baseSet.has(line));
              const removed = basePlan.filter((line) => !nextSet.has(line));
              return { day: dayNum, added, removed };
            })
            .filter((entry) => entry.added.length > 0 || entry.removed.length > 0);
          return { addedOptionIds, removedOptionIds, days };
        })()
      : null;

  async function draftItinerary(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const payload = {
      selected_option_ids: selectedOptions.map((option) => option.id),
      ...(notes.trim() !== "" ? { notes: notes.trim() } : {}),
      ...(refineParentId ? { parent_draft_id: refineParentId } : {}),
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
      setRefineParentId(null);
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
      if (refineParentId === draftId) {
        setRefineParentId(null);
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

  function downloadIcs(draft: ItineraryDraftResponse) {
    const ics = buildIcsCalendar(trip, draft);
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const slug = trip.destination
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `waypoint-${slug || "trip"}.ics`;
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-sm font-medium" htmlFor="draft-notes">
              {refineParentId
                ? "Refinement instructions"
                : "Focus notes (optional)"}
            </label>
            {refineParentId && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-800">
                Refining draft {refineParentId.slice(0, 8)}
                <button
                  className="text-blue-700 hover:text-blue-900"
                  onClick={() => setRefineParentId(null)}
                  type="button"
                >
                  &times;
                </button>
              </span>
            )}
          </div>
          <input
            className={fieldClassName}
            id="draft-notes"
            maxLength={500}
            onChange={(event) => setNotes(event.target.value)}
            placeholder={
              refineParentId
                ? "e.g. Make Day 2 lighter and keep evenings free"
                : "e.g. Prioritize sunrise fort visits, keep evenings unscheduled"
            }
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
            <div className="space-y-3">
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
                      onClick={() => {
                        setActiveDraftId(draft.id);
                        if (compareDraftId === draft.id) {
                          setCompareDraftId(null);
                        }
                      }}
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
                <select
                  aria-label="Compare active draft against"
                  className="ml-auto rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700"
                  onChange={(event) =>
                    setCompareDraftId(event.target.value || null)
                  }
                  value={compareDraft?.id ?? ""}
                >
                  <option value="">Compare with...</option>
                  {itineraries.map((draft, index) =>
                    draft.id === activeDraft.id ? null : (
                      <option key={draft.id} value={draft.id}>
                        v{itineraries.length - index} (
                        {new Date(draft.created_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                        )
                      </option>
                    )
                  )}
                </select>
              </div>

              {compareDraft && diffSummary && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold uppercase tracking-wide text-blue-800">
                      Draft diff (selected baseline &rarr; active)
                    </p>
                    <button
                      className="font-medium text-slate-600 hover:text-slate-800"
                      onClick={() => setCompareDraftId(null)}
                      type="button"
                    >
                      Close diff
                    </button>
                  </div>

                  {compareDraft.generator !== activeDraft.generator ||
                  compareDraft.model !== activeDraft.model ? (
                    <p className="mt-2 text-slate-700">
                      <span className="font-medium">Generator:</span>{" "}
                      {compareDraft.generator}
                      {compareDraft.model ? ` (${compareDraft.model})` : ""}{" "}
                      &rarr; {activeDraft.generator}
                      {activeDraft.model ? ` (${activeDraft.model})` : ""}
                    </p>
                  ) : null}

                  {(diffSummary.addedOptionIds.length > 0 ||
                    diffSummary.removedOptionIds.length > 0) && (
                    <div className="mt-2 space-y-1">
                      <p className="font-medium text-slate-700">
                        Grounded options changed:
                      </p>
                      {diffSummary.addedOptionIds.map((id) => (
                        <p key={`add-${id}`} className="text-emerald-800">
                          + {optionById.get(id)?.label ?? id.slice(0, 8)}
                        </p>
                      ))}
                      {diffSummary.removedOptionIds.map((id) => (
                        <p
                          key={`rem-${id}`}
                          className="text-red-700 line-through"
                        >
                          - {optionById.get(id)?.label ?? id.slice(0, 8)}
                        </p>
                      ))}
                    </div>
                  )}

                  {compareDraft.tradeoff_summary !==
                    activeDraft.tradeoff_summary && (
                    <div className="mt-2 space-y-1">
                      <p className="font-medium text-slate-700">
                        Trade-off summary changed:
                      </p>
                      <p className="text-red-700 line-through">
                        {compareDraft.tradeoff_summary}
                      </p>
                      <p className="text-emerald-800">
                        {activeDraft.tradeoff_summary}
                      </p>
                    </div>
                  )}

                  {diffSummary.days.length > 0 ? (
                    <div className="mt-3 space-y-2 border-t border-blue-100 pt-2">
                      {diffSummary.days.map((entry) => (
                        <div key={entry.day}>
                          <p className="font-semibold text-slate-700">
                            Day {entry.day}
                          </p>
                          {entry.removed.map((line, idx) => (
                            <p
                              key={`r-${idx}`}
                              className="text-red-700 line-through"
                            >
                              - {line}
                            </p>
                          ))}
                          {entry.added.map((line, idx) => (
                            <p key={`a-${idx}`} className="text-emerald-800">
                              + {line}
                            </p>
                          ))}
                        </div>
                      ))}
                    </div>
                  ) : (
                    diffSummary.addedOptionIds.length === 0 &&
                    diffSummary.removedOptionIds.length === 0 &&
                    compareDraft.tradeoff_summary ===
                      activeDraft.tradeoff_summary && (
                      <p className="mt-2 text-slate-600">
                        No differences found between these two drafts.
                      </p>
                    )
                  )}
                </div>
              )}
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
                  className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100"
                  onClick={() => {
                    setRefineParentId(activeDraft.id);
                    document.getElementById("draft-notes")?.focus();
                  }}
                  type="button"
                >
                  Refine this draft
                </button>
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
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  onClick={() => downloadIcs(activeDraft)}
                  type="button"
                >
                  Export .ics
                </button>
                <button
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  onClick={() => window.print()}
                  type="button"
                >
                  Print / PDF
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
