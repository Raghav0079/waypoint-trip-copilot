"use client";

import { FormEvent, useState } from "react";
import {
  OptionResponseSchema,
  OptionSchema,
  OptionSearchRequestSchema,
  OptionSearchResponseSchema,
  OptionUpdateSchema,
  type ItineraryDraftResponse,
  type Option,
  type OptionResponse,
  type OptionSearchResponse,
  type OptionUpdate,
  type TripResponse,
} from "@waypoint/schemas";
import { TripItinerarySection } from "@/components/TripItinerarySection";

const kinds: ReadonlyArray<{ value: Option["kind"]; label: string }> = [
  { value: "flight", label: "Flight" },
  { value: "lodging", label: "Lodging" },
];

const cancellations: ReadonlyArray<{
  value: Option["cancellation"];
  label: string;
}> = [
  { value: "free", label: "Free cancellation" },
  { value: "partial", label: "Partial refund" },
  { value: "non_refundable", label: "Non-refundable" },
  { value: "unknown", label: "Unknown terms" },
];

const cancellationStyles: Record<Option["cancellation"], string> = {
  free: "bg-emerald-50 text-emerald-800",
  partial: "bg-amber-50 text-amber-800",
  non_refundable: "bg-red-50 text-red-800",
  unknown: "bg-slate-100 text-slate-700",
};

const cancellationLabels: Record<Option["cancellation"], string> = {
  free: "Free",
  partial: "Partial",
  non_refundable: "Non-refundable",
  unknown: "Unknown",
};

const fieldClassName =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100";

function toLocalDateTimeInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function cheapestOptionId(
  options: OptionResponse[],
  kind: Option["kind"],
  preferredCurrency: string
): string | null {
  const matches = options.filter(
    (option) => option.kind === kind && option.currency === preferredCurrency
  );
  const pool =
    matches.length > 0
      ? matches
      : options.filter((option) => option.kind === kind);
  if (pool.length === 0) return null;
  return pool.reduce((best, item) =>
    item.total_price < best.total_price ? item : best
  ).id;
}

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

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

export function TripOptionsWorkspace({
  trip,
  initialOptions,
  initialLoadError,
  initialItineraries,
  initialItinerariesLoadError,
  renderedAtIso,
}: {
  trip: TripResponse;
  initialOptions: OptionResponse[];
  initialLoadError: boolean;
  initialItineraries: ItineraryDraftResponse[];
  initialItinerariesLoadError: boolean;
  renderedAtIso: string;
}) {
  const [options, setOptions] = useState<OptionResponse[]>(initialOptions);
  const [selectedFlightId, setSelectedFlightId] = useState<string | null>(() =>
    cheapestOptionId(initialOptions, "flight", trip.currency)
  );
  const [selectedLodgingId, setSelectedLodgingId] = useState<string | null>(
    () => cheapestOptionId(initialOptions, "lodging", trip.currency)
  );

  const [kind, setKind] = useState<Option["kind"]>("flight");
  const [label, setLabel] = useState("");
  const [totalPrice, setTotalPrice] = useState("");
  const [currency, setCurrency] = useState(trip.currency);
  const [cancellation, setCancellation] =
    useState<Option["cancellation"]>("unknown");
  const [travelMinutes, setTravelMinutes] = useState("");
  const [locationNote, setLocationNote] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [checkedAt, setCheckedAt] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editCurrency, setEditCurrency] = useState(trip.currency);
  const [editCancellation, setEditCancellation] =
    useState<Option["cancellation"]>("unknown");
  const [editTravelMinutes, setEditTravelMinutes] = useState("");
  const [editLocationNote, setEditLocationNote] = useState("");
  const [editSourceUrl, setEditSourceUrl] = useState("");
  const [editCheckedAt, setEditCheckedAt] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const renderedAtMs = Date.parse(renderedAtIso);

  const [searchKind, setSearchKind] = useState<Option["kind"]>("flight");
  const [searchOriginCode, setSearchOriginCode] = useState("");
  const [searchDestCode, setSearchDestCode] = useState("");
  const [searchAdults, setSearchAdults] = useState("1");
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<OptionSearchResponse | null>(
    null
  );
  const [savingCandidateIndex, setSavingCandidateIndex] = useState<
    number | null
  >(null);

  const [error, setError] = useState<string | null>(
    initialLoadError
      ? "Could not load existing options from the API."
      : null
  );

  const selectedFlight =
    options.find((item) => item.id === selectedFlightId) ?? null;
  const selectedLodging =
    options.find((item) => item.id === selectedLodgingId) ?? null;
  const selectedPair = [selectedFlight, selectedLodging].filter(
    (item): item is OptionResponse => item !== null
  );
  const currencyMismatches = selectedPair.filter(
    (item) => item.currency !== trip.currency
  );
  const mismatchTotalsByCurrency = Array.from(
    currencyMismatches.reduce((totals, item) => {
      totals.set(
        item.currency,
        (totals.get(item.currency) ?? 0) + item.total_price
      );
      return totals;
    }, new Map<string, number>())
  ).sort(([a], [b]) => a.localeCompare(b));
  const matchingCurrencyTotal = selectedPair
    .filter((item) => item.currency === trip.currency)
    .reduce((sum, item) => sum + item.total_price, 0);
  const budgetRemaining = trip.budget_total - matchingCurrencyTotal;
  const combinedTravelMinutes = selectedPair.reduce(
    (sum, item) => sum + (item.travel_minutes ?? 0),
    0
  );
  const hasTravelMinutes = selectedPair.some(
    (item) => item.travel_minutes !== undefined
  );

  async function persistOption(
    candidate: Option,
    onError: (message: string) => void
  ): Promise<OptionResponse | null> {
    const response = await fetch(`/api/trips/${trip.id}/options`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(candidate),
    });
    const responseBody: unknown = await response.json();

    if (!response.ok) {
      onError(errorDetail(responseBody) ?? "Could not save the option.");
      return null;
    }

    const result = OptionResponseSchema.safeParse(responseBody);
    if (!result.success) {
      onError("The API returned an invalid option response.");
      return null;
    }

    const saved = result.data;
    setOptions((current) => [saved, ...current]);
    if (saved.kind === "flight" && !selectedFlightId) {
      setSelectedFlightId(saved.id);
    }
    if (saved.kind === "lodging" && !selectedLodgingId) {
      setSelectedLodgingId(saved.id);
    }
    return saved;
  }

  async function searchProviderQuotes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearchError(null);

    const candidate = {
      kind: searchKind,
      ...(searchOriginCode.trim() !== ""
        ? { origin_code: searchOriginCode.trim().toUpperCase() }
        : {}),
      ...(searchDestCode.trim() !== ""
        ? { destination_code: searchDestCode.trim().toUpperCase() }
        : {}),
      adults: Number(searchAdults) || 1,
      max_results: 5,
    };

    const parsed = OptionSearchRequestSchema.safeParse(candidate);
    if (!parsed.success) {
      setSearchError(
        parsed.error.issues[0]?.message ??
          "Check your IATA airport/city codes and passenger count."
      );
      return;
    }

    setIsSearching(true);
    try {
      const response = await fetch(`/api/trips/${trip.id}/options/search`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setSearchError(errorDetail(body) ?? "Provider search failed.");
        return;
      }
      const parsedResponse = OptionSearchResponseSchema.safeParse(body);
      if (!parsedResponse.success) {
        setSearchError("The API returned an invalid provider search response.");
        return;
      }
      setSearchResult(parsedResponse.data);
    } catch (err) {
      console.error("Provider search failed", err);
      setSearchError("Could not reach the trip service for provider quotes.");
    } finally {
      setIsSearching(false);
    }
  }

  async function saveSearchedOption(option: Option, index: number) {
    setSearchError(null);
    setSavingCandidateIndex(index);
    try {
      await persistOption(option, setSearchError);
    } catch (err) {
      console.error("Saving searched option failed", err);
      setSearchError("Could not reach the trip service to save the quote.");
    } finally {
      setSavingCandidateIndex(null);
    }
  }

  async function submitOption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const parsedCheckedAt = checkedAt ? new Date(checkedAt) : new Date();
    if (Number.isNaN(parsedCheckedAt.getTime())) {
      setError("Provide a valid checked timestamp.");
      return;
    }

    const parsedTravelMinutes =
      travelMinutes.trim() === "" ? undefined : Number(travelMinutes);

    const candidate = {
      kind,
      label,
      total_price: Number(totalPrice),
      currency: currency.trim().toUpperCase(),
      cancellation,
      ...(parsedTravelMinutes !== undefined
        ? { travel_minutes: parsedTravelMinutes }
        : {}),
      ...(locationNote.trim() !== ""
        ? { location_note: locationNote.trim() }
        : {}),
      source_url: sourceUrl.trim(),
      checked_at: parsedCheckedAt.toISOString(),
      origin: "manual" as const,
    };

    const parsed = OptionSchema.safeParse(candidate);
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.message ??
          "Check the option details and provenance URL."
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const saved = await persistOption(parsed.data, setError);
      if (!saved) {
        return;
      }

      setLabel("");
      setTotalPrice("");
      setTravelMinutes("");
      setLocationNote("");
      setSourceUrl("");
      setCheckedAt(toLocalDateTimeInput(new Date()));
    } catch (submissionError) {
      console.error("Option submission failed", submissionError);
      setError("Could not reach the trip service. Check that the API is running.");
    } finally {
      setIsSubmitting(false);
    }
  }

  function startEditingOption(option: OptionResponse) {
    setEditingId(option.id);
    setEditLabel(option.label);
    setEditPrice(String(option.total_price));
    setEditCurrency(option.currency);
    setEditCancellation(option.cancellation);
    setEditTravelMinutes(
      option.travel_minutes !== undefined ? String(option.travel_minutes) : ""
    );
    setEditLocationNote(option.location_note ?? "");
    setEditSourceUrl(option.source_url);
    setEditCheckedAt(toLocalDateTimeInput(new Date(option.checked_at)));
    setEditError(null);
  }

  async function patchOption(
    optionId: string,
    patch: OptionUpdate,
    onError: (message: string) => void
  ): Promise<boolean> {
    setUpdatingId(optionId);
    try {
      const response = await fetch(
        `/api/trips/${trip.id}/options/${optionId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        }
      );
      const body: unknown = await response.json();
      if (!response.ok) {
        onError(errorDetail(body) ?? "Could not update the option.");
        return false;
      }
      const parsed = OptionResponseSchema.safeParse(body);
      if (!parsed.success) {
        onError("The API returned an invalid option response.");
        return false;
      }
      setOptions((current) =>
        current.map((item) => (item.id === optionId ? parsed.data : item))
      );
      return true;
    } catch (patchError) {
      console.error("Option update failed", patchError);
      onError("Could not reach the trip service to update the option.");
      return false;
    } finally {
      setUpdatingId(null);
    }
  }

  async function saveOptionEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingId) return;
    setEditError(null);

    const parsedCheckedAt = editCheckedAt ? new Date(editCheckedAt) : new Date();
    if (Number.isNaN(parsedCheckedAt.getTime())) {
      setEditError("Provide a valid checked timestamp.");
      return;
    }

    const parsed = OptionUpdateSchema.safeParse({
      label: editLabel,
      total_price: Number(editPrice),
      currency: editCurrency.trim().toUpperCase(),
      cancellation: editCancellation,
      travel_minutes:
        editTravelMinutes.trim() === "" ? null : Number(editTravelMinutes),
      location_note:
        editLocationNote.trim() === "" ? null : editLocationNote.trim(),
      source_url: editSourceUrl.trim(),
      checked_at: parsedCheckedAt.toISOString(),
    });
    if (!parsed.success) {
      setEditError(
        parsed.error.issues[0]?.message ?? "Check the updated option details."
      );
      return;
    }

    const saved = await patchOption(editingId, parsed.data, setEditError);
    if (saved) {
      setEditingId(null);
    }
  }

  async function removeOption(optionId: string) {
    setError(null);
    setDeletingId(optionId);
    try {
      const response = await fetch(
        `/api/trips/${trip.id}/options/${optionId}`,
        { method: "DELETE" }
      );
      if (!response.ok) {
        const body: unknown = await response.json();
        setError(errorDetail(body) ?? "Could not remove the option.");
        return;
      }

      const nextOptions = options.filter((item) => item.id !== optionId);
      setOptions(nextOptions);
      if (selectedFlightId === optionId) {
        setSelectedFlightId(
          cheapestOptionId(nextOptions, "flight", trip.currency)
        );
      }
      if (selectedLodgingId === optionId) {
        setSelectedLodgingId(
          cheapestOptionId(nextOptions, "lodging", trip.currency)
        );
      }
    } catch (deleteError) {
      console.error("Option deletion failed", deleteError);
      setError("Could not reach the trip service to delete the option.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="mt-8 space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              Options &amp; trade-offs
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Every option requires a verified source URL and check timestamp.
              Select a flight and lodging below to compare budget and terms.
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500">
            {options.length} saved {options.length === 1 ? "option" : "options"}
          </span>
        </div>

        <dl className="mt-6 grid gap-4 rounded-xl border border-slate-100 bg-slate-50 p-4 sm:grid-cols-3">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Selected combo ({trip.currency})
            </dt>
            <dd className="mt-1 text-lg font-semibold text-slate-900">
              {selectedPair.length > 0
                ? `${trip.currency} ${matchingCurrencyTotal.toLocaleString()}`
                : "None selected"}
            </dd>
            {mismatchTotalsByCurrency.length > 0 && (
              <p className="mt-1 text-xs text-amber-700">
                Unconverted (excluded):{" "}
                {mismatchTotalsByCurrency
                  .map(([code, total]) => `${code} ${total.toLocaleString()}`)
                  .join(", ")}
              </p>
            )}
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Remaining budget
            </dt>
            <dd
              className={`mt-1 text-lg font-semibold ${
                budgetRemaining < 0 ? "text-red-700" : "text-emerald-700"
              }`}
            >
              {trip.currency} {budgetRemaining.toLocaleString()}
            </dd>
            <p className="mt-1 text-xs text-slate-500">
              of {trip.currency} {trip.budget_total.toLocaleString()} total
            </p>
          </div>

          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Selected travel &amp; terms
            </dt>
            <dd className="mt-1 text-sm font-medium text-slate-900">
              {hasTravelMinutes ? `${combinedTravelMinutes} min transit` : "—"}
            </dd>
            <p className="mt-1 text-xs text-slate-500">
              {selectedPair.length > 0
                ? selectedPair
                    .map(
                      (item) =>
                        `${item.kind}: ${cancellationLabels[item.cancellation]}`
                    )
                    .join(" · ")
                : "Select options below to compare"}
            </p>
          </div>
        </dl>

        {options.length === 0 ? (
          <p className="mt-6 text-sm text-slate-500">
            No flight or lodging options recorded yet. Add one below to begin
            comparing trade-offs.
          </p>
        ) : (
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-3">Compare</th>
                  <th className="py-2 pr-3">Option</th>
                  <th className="py-2 pr-3">Price</th>
                  <th className="py-2 pr-3">Cancellation</th>
                  <th className="py-2 pr-3">Transit</th>
                  <th className="py-2 pr-3">Provenance</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {options.map((option) => {
                  const isSelected =
                    option.kind === "flight"
                      ? selectedFlightId === option.id
                      : selectedLodgingId === option.id;
                  return (
                    <tr
                      key={option.id}
                      className={isSelected ? "bg-blue-50/50" : undefined}
                    >
                      <td className="py-3 pr-3 align-top">
                        <input
                          aria-label={`Select ${option.label} for comparison`}
                          checked={isSelected}
                          name={`compare-${option.kind}`}
                          onChange={() => {
                            if (option.kind === "flight") {
                              setSelectedFlightId(option.id);
                            } else {
                              setSelectedLodgingId(option.id);
                            }
                          }}
                          type="radio"
                        />
                      </td>
                      <td className="py-3 pr-3 align-top">
                        <span className="inline-block rounded bg-slate-100 px-2 py-0.5 text-xs font-medium capitalize text-slate-700">
                          {option.kind}
                        </span>
                        <p className="mt-1 font-medium text-slate-900">
                          {option.label}
                        </p>
                        {option.location_note && (
                          <p className="text-xs text-slate-500">
                            {option.location_note}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-3 align-top font-medium text-slate-900">
                        {option.currency} {option.total_price.toLocaleString()}
                      </td>
                      <td className="py-3 pr-3 align-top">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${cancellationStyles[option.cancellation]}`}
                        >
                          {cancellationLabels[option.cancellation]}
                        </span>
                      </td>
                      <td className="py-3 pr-3 align-top text-slate-600">
                        {option.travel_minutes !== undefined
                          ? `${option.travel_minutes} min`
                          : "—"}
                      </td>
                      <td className="py-3 pr-3 align-top text-xs text-slate-600">
                        <a
                          className="font-medium text-blue-700 underline hover:text-blue-800"
                          href={option.source_url}
                          rel="noopener noreferrer"
                          target="_blank"
                        >
                          Source ({option.origin})
                        </a>
                        <p className="mt-0.5 text-slate-500">
                          Checked {new Date(option.checked_at).toLocaleString()}
                        </p>
                        {renderedAtMs - Date.parse(option.checked_at) >
                          STALE_THRESHOLD_MS && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="inline-block rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                              Stale (&gt;24h)
                            </span>
                            <button
                              className="text-[11px] font-medium text-blue-700 underline hover:text-blue-800 disabled:opacity-50"
                              disabled={updatingId === option.id}
                              onClick={() =>
                                void patchOption(
                                  option.id,
                                  { checked_at: new Date().toISOString() },
                                  setError
                                )
                              }
                              type="button"
                            >
                              Mark checked now
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-3 text-right align-top">
                        <div className="flex justify-end gap-2">
                          <button
                            className="text-xs font-medium text-blue-700 hover:text-blue-800"
                            onClick={() => startEditingOption(option)}
                            type="button"
                          >
                            Edit
                          </button>
                          <button
                            className="text-xs font-medium text-red-700 hover:text-red-800 disabled:opacity-50"
                            disabled={deletingId === option.id}
                            onClick={() => void removeOption(option.id)}
                            type="button"
                          >
                            {deletingId === option.id ? "Removing..." : "Remove"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {editingId && (
          <form
            className="mt-5 space-y-3 rounded-xl border border-blue-200 bg-blue-50/40 p-4"
            onSubmit={(event) => void saveOptionEdit(event)}
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-blue-800">
                Edit option
              </p>
              <button
                className="text-xs font-medium text-slate-600 hover:text-slate-800"
                onClick={() => {
                  setEditingId(null);
                  setEditError(null);
                }}
                type="button"
              >
                Cancel
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <label className="text-xs font-medium" htmlFor="edit-opt-label">
                  Label
                </label>
                <input
                  className={fieldClassName}
                  id="edit-opt-label"
                  onChange={(event) => setEditLabel(event.target.value)}
                  required
                  value={editLabel}
                />
              </div>
              <div>
                <label className="text-xs font-medium" htmlFor="edit-opt-price">
                  Total price
                </label>
                <input
                  className={fieldClassName}
                  id="edit-opt-price"
                  min="0"
                  onChange={(event) => setEditPrice(event.target.value)}
                  required
                  step="0.01"
                  type="number"
                  value={editPrice}
                />
              </div>
              <div>
                <label
                  className="text-xs font-medium"
                  htmlFor="edit-opt-currency"
                >
                  Currency
                </label>
                <input
                  autoCapitalize="characters"
                  className={fieldClassName}
                  id="edit-opt-currency"
                  maxLength={3}
                  minLength={3}
                  onChange={(event) => setEditCurrency(event.target.value)}
                  required
                  value={editCurrency}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <div>
                <label
                  className="text-xs font-medium"
                  htmlFor="edit-opt-cancellation"
                >
                  Cancellation
                </label>
                <select
                  className={fieldClassName}
                  id="edit-opt-cancellation"
                  onChange={(event) => {
                    const next = cancellations.find(
                      (item) => item.value === event.target.value
                    );
                    if (next) setEditCancellation(next.value);
                  }}
                  value={editCancellation}
                >
                  {cancellations.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  className="text-xs font-medium"
                  htmlFor="edit-opt-transit"
                >
                  Transit minutes
                </label>
                <input
                  className={fieldClassName}
                  id="edit-opt-transit"
                  min="0"
                  onChange={(event) => setEditTravelMinutes(event.target.value)}
                  placeholder="Optional"
                  step="1"
                  type="number"
                  value={editTravelMinutes}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs font-medium" htmlFor="edit-opt-source">
                  Source URL
                </label>
                <input
                  className={fieldClassName}
                  id="edit-opt-source"
                  onChange={(event) => setEditSourceUrl(event.target.value)}
                  required
                  type="url"
                  value={editSourceUrl}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium" htmlFor="edit-opt-note">
                  Location or trade-off note
                </label>
                <input
                  className={fieldClassName}
                  id="edit-opt-note"
                  onChange={(event) => setEditLocationNote(event.target.value)}
                  value={editLocationNote}
                />
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <label
                    className="text-xs font-medium"
                    htmlFor="edit-opt-checked"
                  >
                    Checked at
                  </label>
                  <button
                    className="text-[11px] font-medium text-blue-700 hover:text-blue-800"
                    onClick={() =>
                      setEditCheckedAt(toLocalDateTimeInput(new Date()))
                    }
                    type="button"
                  >
                    Use now
                  </button>
                </div>
                <input
                  className={fieldClassName}
                  id="edit-opt-checked"
                  onChange={(event) => setEditCheckedAt(event.target.value)}
                  type="datetime-local"
                  value={editCheckedAt}
                />
              </div>
            </div>
            {editError && (
              <p
                className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800"
                role="alert"
              >
                {editError}
              </p>
            )}
            <button
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-800 disabled:opacity-60"
              disabled={updatingId === editingId}
              type="submit"
            >
              {updatingId === editingId ? "Saving..." : "Save option"}
            </button>
          </form>
        )}

        {selectedPair.length >= 2 && (
          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Side-by-side comparison
            </h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {selectedPair.map((item) => {
                const pct =
                  item.currency === trip.currency && trip.budget_total > 0
                    ? ((item.total_price / trip.budget_total) * 100).toFixed(1)
                    : null;
                const isStale =
                  renderedAtMs - Date.parse(item.checked_at) >
                  STALE_THRESHOLD_MS;
                return (
                  <div
                    key={item.id}
                    className="rounded-lg border border-slate-200 bg-white p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium capitalize text-slate-700">
                        {item.kind}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-medium ${cancellationStyles[item.cancellation]}`}
                      >
                        {cancellationLabels[item.cancellation]}
                      </span>
                    </div>
                    <p className="mt-2 text-sm font-semibold text-slate-900">
                      {item.label}
                    </p>
                    <dl className="mt-2 grid grid-cols-2 gap-y-1 text-slate-600">
                      <dt>Price</dt>
                      <dd className="text-right font-medium text-slate-900">
                        {item.currency} {item.total_price.toLocaleString()}
                        {pct !== null ? ` (${pct}%)` : ""}
                      </dd>
                      <dt>Transit</dt>
                      <dd className="text-right">
                        {item.travel_minutes !== undefined
                          ? `${item.travel_minutes} min`
                          : "—"}
                      </dd>
                      <dt>Source</dt>
                      <dd className="text-right capitalize">
                        {item.origin} &middot;{" "}
                        {isStale ? (
                          <span className="text-amber-700">stale</span>
                        ) : (
                          <span className="text-emerald-700">fresh</span>
                        )}
                      </dd>
                    </dl>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">
              Search provider quotes
            </h3>
            <p className="mt-1 text-sm text-slate-600">
              Fetch flight or lodging quotes via the configured provider (Amadeus
              when credentials are set, or sandbox reference quotes locally).
            </p>
          </div>
          {searchResult && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                searchResult.is_live
                  ? "bg-emerald-50 text-emerald-800"
                  : "bg-amber-50 text-amber-800"
              }`}
            >
              {searchResult.is_live ? "Live Amadeus" : "Sandbox reference"}
            </span>
          )}
        </div>

        <form className="mt-5 space-y-4" onSubmit={searchProviderQuotes}>
          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <label className="text-sm font-medium" htmlFor="search-kind">
                Kind
              </label>
              <select
                className={fieldClassName}
                id="search-kind"
                onChange={(event) => {
                  const next = kinds.find(
                    (item) => item.value === event.target.value
                  );
                  if (next) setSearchKind(next.value);
                }}
                value={searchKind}
              >
                {kinds.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            {searchKind === "flight" && (
              <div>
                <label className="text-sm font-medium" htmlFor="search-origin">
                  Origin IATA
                </label>
                <input
                  autoCapitalize="characters"
                  className={fieldClassName}
                  id="search-origin"
                  maxLength={3}
                  onChange={(event) => setSearchOriginCode(event.target.value)}
                  placeholder="e.g. DEL"
                  value={searchOriginCode}
                />
              </div>
            )}

            <div>
              <label className="text-sm font-medium" htmlFor="search-dest">
                Destination IATA
              </label>
              <input
                autoCapitalize="characters"
                className={fieldClassName}
                id="search-dest"
                maxLength={3}
                onChange={(event) => setSearchDestCode(event.target.value)}
                placeholder="e.g. JAI"
                value={searchDestCode}
              />
            </div>

            <div>
              <label className="text-sm font-medium" htmlFor="search-adults">
                Travelers
              </label>
              <input
                className={fieldClassName}
                id="search-adults"
                max={9}
                min={1}
                onChange={(event) => setSearchAdults(event.target.value)}
                type="number"
                value={searchAdults}
              />
            </div>
          </div>

          {searchError && (
            <p
              className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800"
              role="alert"
            >
              {searchError}
            </p>
          )}

          <button
            className="rounded-lg border border-blue-700 bg-white px-5 py-2.5 text-sm font-semibold text-blue-700 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60"
            disabled={isSearching}
            type="submit"
          >
            {isSearching ? "Searching quotes..." : "Find provider quotes"}
          </button>
        </form>

        {searchResult && (
          <div className="mt-5 space-y-3 border-t border-slate-100 pt-5">
            {searchResult.options.length === 0 ? (
              <p className="text-sm text-slate-500">
                No matching quotes returned for those parameters.
              </p>
            ) : (
              searchResult.options.map((candidate, index) => (
                <div
                  key={`${candidate.label}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 text-sm"
                >
                  <div>
                    <p className="font-medium text-slate-900">
                      {candidate.label}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      {candidate.currency}{" "}
                      {candidate.total_price.toLocaleString()} &middot;{" "}
                      {cancellationLabels[candidate.cancellation]}
                      {candidate.travel_minutes !== undefined
                        ? ` · ${candidate.travel_minutes} min`
                        : ""}
                      {candidate.location_note
                        ? ` · ${candidate.location_note}`
                        : ""}
                    </p>
                  </div>
                  <button
                    className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
                    disabled={savingCandidateIndex === index}
                    onClick={() => void saveSearchedOption(candidate, index)}
                    type="button"
                  >
                    {savingCandidateIndex === index
                      ? "Saving..."
                      : "Save to comparison"}
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <h3 className="text-lg font-semibold text-slate-900">
          Add grounded option
        </h3>
        <p className="mt-1 text-sm text-slate-600">
          Record a manually verified flight or lodging quote with its source URL
          and check timestamp.
        </p>

        <form className="mt-5 space-y-4" onSubmit={submitOption}>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="text-sm font-medium" htmlFor="option-kind">
                Kind
              </label>
              <select
                className={fieldClassName}
                id="option-kind"
                onChange={(event) => {
                  const next = kinds.find(
                    (item) => item.value === event.target.value
                  );
                  if (next) setKind(next.value);
                }}
                value={kind}
              >
                {kinds.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="text-sm font-medium" htmlFor="option-label">
                Option label
              </label>
              <input
                className={fieldClassName}
                id="option-label"
                onChange={(event) => setLabel(event.target.value)}
                placeholder="e.g. IndiGo 6E-204 DEL-JAI or Pearl Palace Heritage"
                required
                value={label}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <label className="text-sm font-medium" htmlFor="option-price">
                Total price
              </label>
              <input
                className={fieldClassName}
                id="option-price"
                min="0"
                onChange={(event) => setTotalPrice(event.target.value)}
                placeholder="8400"
                required
                step="0.01"
                type="number"
                value={totalPrice}
              />
            </div>

            <div>
              <label className="text-sm font-medium" htmlFor="option-currency">
                Currency
              </label>
              <input
                autoCapitalize="characters"
                className={fieldClassName}
                id="option-currency"
                maxLength={3}
                minLength={3}
                onChange={(event) => setCurrency(event.target.value)}
                required
                value={currency}
              />
            </div>

            <div>
              <label
                className="text-sm font-medium"
                htmlFor="option-cancellation"
              >
                Cancellation
              </label>
              <select
                className={fieldClassName}
                id="option-cancellation"
                onChange={(event) => {
                  const next = cancellations.find(
                    (item) => item.value === event.target.value
                  );
                  if (next) setCancellation(next.value);
                }}
                value={cancellation}
              >
                {cancellations.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-sm font-medium" htmlFor="option-transit">
                Transit minutes
              </label>
              <input
                className={fieldClassName}
                id="option-transit"
                min="0"
                onChange={(event) => setTravelMinutes(event.target.value)}
                placeholder="Optional"
                step="1"
                type="number"
                value={travelMinutes}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="text-sm font-medium" htmlFor="option-source">
                Source URL
              </label>
              <input
                className={fieldClassName}
                id="option-source"
                onChange={(event) => setSourceUrl(event.target.value)}
                placeholder="https://provider.example/quote"
                required
                type="url"
                value={sourceUrl}
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium" htmlFor="option-checked">
                  Checked at (local time)
                </label>
                <button
                  className="text-xs font-medium text-blue-700 hover:text-blue-800"
                  onClick={() => setCheckedAt(toLocalDateTimeInput(new Date()))}
                  type="button"
                >
                  Use now
                </button>
              </div>
              <input
                className={fieldClassName}
                id="option-checked"
                onChange={(event) => setCheckedAt(event.target.value)}
                type="datetime-local"
                value={checkedAt}
              />
              <p className="mt-1 text-xs text-slate-500">
                Leave blank to record the current time when saving.
              </p>
            </div>
          </div>

          <div>
            <label className="text-sm font-medium" htmlFor="option-note">
              Location or trade-off note
            </label>
            <input
              className={fieldClassName}
              id="option-note"
              onChange={(event) => setLocationNote(event.target.value)}
              placeholder="Optional, e.g. 15 min walk from Old City; morning departure"
              value={locationNote}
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
            disabled={isSubmitting}
            type="submit"
          >
            {isSubmitting ? "Saving option..." : "Add verified option"}
          </button>
        </form>
      </div>

      <TripItinerarySection
        initialItineraries={initialItineraries}
        initialLoadError={initialItinerariesLoadError}
        options={options}
        selectedOptions={selectedPair}
        trip={trip}
      />
    </section>
  );
}
