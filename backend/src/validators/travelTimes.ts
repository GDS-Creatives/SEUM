import { z } from 'zod';

export const createTravelTimeSchema = z.object({
  fromLocationId: z.string().uuid(),
  toLocationId: z.string().uuid(),
  minutes: z.number().int().positive().max(1440),
});

export const updateTravelTimeSchema = createTravelTimeSchema.partial();

export const listTravelTimesQuerySchema = z.object({
  fromLocationId: z.string().uuid().optional(),
  toLocationId: z.string().uuid().optional(),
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
});

export type CreateTravelTimeInput = z.infer<typeof createTravelTimeSchema>;
export type UpdateTravelTimeInput = z.infer<typeof updateTravelTimeSchema>;
export type ListTravelTimesQuery = z.infer<typeof listTravelTimesQuerySchema>;
