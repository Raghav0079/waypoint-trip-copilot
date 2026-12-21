"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function DeleteTripButton({ tripId }: { tripId: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmDelete() {
    setError(null);
    setIsDeleting(true);
    try {
      const response = await fetch(`/api/trips/${tripId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        setError("Could not delete trip.");
        setIsDeleting(false);
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Could not reach the trip service.");
      setIsDeleting(false);
    }
  }

  if (!confirming) {
    return (
      <button
        className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-700"
        onClick={() => setConfirming(true)}
        type="button"
      >
        Delete trip
      </button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {error && <span className="text-xs text-red-700">{error}</span>}
      <button
        className="rounded-lg bg-red-700 px-3 py-1 text-xs font-semibold text-white transition hover:bg-red-800 disabled:opacity-60"
        disabled={isDeleting}
        onClick={() => void confirmDelete()}
        type="button"
      >
        {isDeleting ? "Deleting..." : "Confirm delete"}
      </button>
      <button
        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
        disabled={isDeleting}
        onClick={() => {
          setConfirming(false);
          setError(null);
        }}
        type="button"
      >
        Cancel
      </button>
    </div>
  );
}
