import { TripRequestSchema, type TripRequest } from "@waypoint/schemas";

const paces: TripRequest["pace"][] = ["relaxed", "balanced", "packed"];
const defaultCurrency = TripRequestSchema.shape.currency.parse(undefined);

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-blue-700">
        Waypoint
      </p>
      <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">
        Make your next trip decision with confidence.
      </h1>
      <p className="mt-5 max-w-2xl text-lg leading-8 text-slate-600">
        Compare sourced travel options, understand the trade-offs, and stay in
        control. Waypoint never books on your behalf.
      </p>
      <div className="mt-8 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <p className="font-medium">Your trip workspace is ready to build.</p>
        <p className="mt-2 text-sm text-slate-600">
          Default currency: {defaultCurrency}. Available paces: {paces.join(", ")}.
        </p>
      </div>
    </main>
  );
}
