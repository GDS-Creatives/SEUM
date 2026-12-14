import { z } from 'zod';

export const createTravelTimeSchema = z.object({
  fromLocationId: z.string().uuid(),
  toLocationId: z.string().uuid(),
  minutes: z.number().int().positive().max(1440),
  /** C3: omit/null for a generic drive time that applies to every vehicle. */
  vehicleType: z.string().trim().max(50).nullable().optional(),
});

export const updateTravelTimeSchema = createTravelTimeSchema.partial();

export const listTravelTimesQuerySchema = z.object({
  fromLocationId: z.string().uuid().optional(),
  toLocationId: z.string().uuid().optional(),
  vehicleType: z.string().trim().max(50).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(200).default(50),
});

export const listLocationsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  type: z.enum(['airport', 'terminal', 'hotel', 'station', 'ziyarah', 'other']).optional(),
});

export const lookupTravelTimeQuerySchema = z.object({
  from: z.string().min(1).max(255),
  to: z.string().min(1).max(255),
  /** C3: prefer the row for this vehicle type, fall back to the generic row. */
  vehicleType: z.string().trim().max(50).optional(),
});

export type CreateTravelTimeInput = z.infer<typeof createTravelTimeSchema>;
export type UpdateTravelTimeInput = z.infer<typeof updateTravelTimeSchema>;
export type ListTravelTimesQuery = z.infer<typeof listTravelTimesQuerySchema>;
