"use client";

import { FormEvent, useState } from "react";
import {
  OptionResponseSchema,
  OptionSchema,
  OptionSearchRequestSchema,
  OptionSearchResponseSchema,
  type ItineraryDraftResponse,
  type Option,
  type OptionResponse,
  type OptionSearchResponse,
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
            {currencyMismatches.length > 0 && (
              <p className="mt-1 text-xs text-amber-700">
                Excludes {currencyMismatches.length} option(s) in another
                currency.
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
                          <span className="mt-1 inline-block rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                            Stale (&gt;24h) — re-verify quote
                          </span>
                        )}
                      </td>
                      <td className="py-3 text-right align-top">
                        <button
                          className="text-xs font-medium text-red-700 hover:text-red-800 disabled:opacity-50"
                          disabled={deletingId === option.id}
                          onClick={() => void removeOption(option.id)}
                          type="button"
                        >
                          {deletingId === option.id ? "Removing..." : "Remove"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
