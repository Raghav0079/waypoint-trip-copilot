import { z } from "zod";

const currencySchema = z.string().regex(/^[A-Z]{3}$/);
const nonEmptyStringSchema = z.string().trim().min(1);
const tripRequestShape = {
  destination: z.string().trim().min(1).max(200),
  start: z.iso.date(),
  end: z.iso.date(),
  budget_total: z.number().finite().nonnegative().lt(100000000000000),
  currency: currencySchema.default("INR"),
  pace: z.enum(["relaxed", "balanced", "packed"]),
  preferences: z.array(nonEmptyStringSchema),
  constraints: z.array(nonEmptyStringSchema),
};

export const TripRequestSchema = z
  .object(tripRequestShape)
  .strict()
  .refine((trip) => trip.end > trip.start, {
    message: "end must be after start",
    path: ["end"],
  });

export const TripUpdateSchema = z
  .object({
    destination: tripRequestShape.destination.optional(),
    start: tripRequestShape.start.optional(),
    end: tripRequestShape.end.optional(),
    budget_total: tripRequestShape.budget_total.optional(),
    currency: currencySchema.optional(),
    pace: tripRequestShape.pace.optional(),
    preferences: tripRequestShape.preferences.optional(),
    constraints: tripRequestShape.constraints.optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: "at least one field must be provided",
  })
  .refine(
    (patch) =>
      patch.start === undefined ||
      patch.end === undefined ||
      patch.end > patch.start,
    {
      message: "end must be after start",
      path: ["end"],
    }
  );

export const TripIdSchema = z.uuid();

export const TripResponseSchema = TripRequestSchema.safeExtend({
  id: TripIdSchema,
  created_at: z.iso.datetime({ offset: true }),
});

export const TripListSchema = z.array(TripResponseSchema);

export const OptionSchema = z
  .object({
    kind: z.enum(["flight", "lodging"]),
    label: z.string().trim().min(1),
    total_price: z.number().finite().nonnegative(),
    currency: currencySchema,
    cancellation: z.enum(["free", "partial", "non_refundable", "unknown"]),
    travel_minutes: z.number().int().nonnegative().optional(),
    location_note: z.string().optional(),
    source_url: z.string().url().refine((value) => /^https?:/.test(value)),
    checked_at: z.iso.datetime({ offset: true }),
    origin: z.enum(["api", "manual"]),
  })
  .strict();

export const OptionUpdateSchema = z
  .object({
    kind: z.enum(["flight", "lodging"]).optional(),
    label: z.string().trim().min(1).optional(),
    total_price: z.number().finite().nonnegative().optional(),
    currency: currencySchema.optional(),
    cancellation: z
      .enum(["free", "partial", "non_refundable", "unknown"])
      .optional(),
    travel_minutes: z.number().int().nonnegative().nullable().optional(),
    location_note: z.string().nullable().optional(),
    source_url: z
      .string()
      .url()
      .refine((value) => /^https?:/.test(value))
      .optional(),
    checked_at: z.iso.datetime({ offset: true }).optional(),
    origin: z.enum(["api", "manual"]).optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: "at least one field must be provided",
  });

export const OptionResponseSchema = OptionSchema.safeExtend({
  id: TripIdSchema,
  trip_id: TripIdSchema,
  created_at: z.iso.datetime({ offset: true }),
});

export const OptionListSchema = z.array(OptionResponseSchema);

const iataCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "IATA code must be 3 uppercase letters");

export const OptionSearchRequestSchema = z
  .object({
    kind: z.enum(["flight", "lodging"]),
    origin_code: iataCodeSchema.optional(),
    destination_code: iataCodeSchema.optional(),
    adults: z.number().int().min(1).max(9).default(1),
    max_results: z.number().int().min(1).max(10).default(5),
  })
  .strict();

export const OptionSearchResponseSchema = z
  .object({
    provider: z.enum(["amadeus", "sandbox"]),
    is_live: z.boolean(),
    options: z.array(OptionSchema),
  })
  .strict();

export const ItineraryAssumptionSchema = z
  .object({
    label: nonEmptyStringSchema,
    detail: nonEmptyStringSchema,
  })
  .strict();

export const ItineraryDaySchema = z
  .object({
    day: z.number().int().positive(),
    plan: z.array(nonEmptyStringSchema).min(1),
    assumptions: z.array(ItineraryAssumptionSchema),
  })
  .strict();

export const ItineraryDraftRequestSchema = z
  .object({
    selected_option_ids: z.array(TripIdSchema).max(10).default([]),
    notes: z.string().trim().min(1).max(500).optional(),
    parent_draft_id: TripIdSchema.optional(),
  })
  .strict();

export const ItineraryDraftResponseSchema = z
  .object({
    id: TripIdSchema,
    trip_id: TripIdSchema,
    selected_option_ids: z.array(TripIdSchema),
    days: z.array(ItineraryDaySchema).min(1),
    tradeoff_summary: nonEmptyStringSchema,
    generator: z.enum(["nvidia_nim", "fallback"]),
    model: nonEmptyStringSchema.optional(),
    created_at: z.iso.datetime({ offset: true }),
  })
  .strict();

export const ItineraryDraftListSchema = z.array(ItineraryDraftResponseSchema);

export type TripRequest = z.infer<typeof TripRequestSchema>;
export type TripUpdate = z.infer<typeof TripUpdateSchema>;
export type TripResponse = z.infer<typeof TripResponseSchema>;
export type Option = z.infer<typeof OptionSchema>;
export type OptionUpdate = z.infer<typeof OptionUpdateSchema>;
export type OptionResponse = z.infer<typeof OptionResponseSchema>;
export type OptionSearchRequest = z.infer<typeof OptionSearchRequestSchema>;
export type OptionSearchResponse = z.infer<typeof OptionSearchResponseSchema>;
export type ItineraryAssumption = z.infer<typeof ItineraryAssumptionSchema>;
export type ItineraryDay = z.infer<typeof ItineraryDaySchema>;
export type ItineraryDraftRequest = z.infer<typeof ItineraryDraftRequestSchema>;
export type ItineraryDraftResponse = z.infer<typeof ItineraryDraftResponseSchema>;
