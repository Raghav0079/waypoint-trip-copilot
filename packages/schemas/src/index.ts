import { z } from "zod";

const currencySchema = z.string().regex(/^[A-Z]{3}$/);

export const TripRequestSchema = z
  .object({
    destination: z.string().trim().min(1),
    start: z.iso.date(),
    end: z.iso.date(),
    budget_total: z.number().finite().nonnegative(),
    currency: currencySchema.default("INR"),
    pace: z.enum(["relaxed", "balanced", "packed"]),
    preferences: z.array(z.string()),
    constraints: z.array(z.string()),
  })
  .strict()
  .refine((trip) => trip.end > trip.start, {
    message: "end must be after start",
    path: ["end"],
  });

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

export const ItineraryDaySchema = z
  .object({
    day: z.number().int().positive(),
    plan: z.array(z.string()),
    assumptions: z.array(
      z
        .object({
          label: z.string().trim().min(1),
          detail: z.string().trim().min(1),
        })
        .strict()
    ),
  })
  .strict();

export type TripRequest = z.infer<typeof TripRequestSchema>;
export type Option = z.infer<typeof OptionSchema>;
export type ItineraryDay = z.infer<typeof ItineraryDaySchema>;
