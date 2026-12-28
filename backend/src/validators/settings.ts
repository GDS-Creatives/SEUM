import { z } from 'zod';

const bufferRecord = z.record(z.string(), z.number().int().min(0).max(600));
const seatRecord = z.record(z.string(), z.number().int().min(1).max(200));

/**
 * Partial payload for PUT /settings/company.
 * Every field is optional; the service merges it over the current values.
 */
export const tripSettingsPatchSchema = z
  .object({
    exitBufferMin: bufferRecord.optional(),
    checkInMin: z
      .object({
        international: z.number().int().min(0).max(720).optional(),
        domestic: z.number().int().min(0).max(720).optional(),
      })
      .strict()
      .optional(),
    departureBufferMin: z
      .object({
        international: z.number().int().min(0).max(720).optional(),
        domestic: z.number().int().min(0).max(720).optional(),
      })
      .strict()
      .optional(),
    seatCapacity: seatRecord.optional(),
    legStartWindowMin: z.number().int().min(0).max(1440).optional(),
    maxDrivingHoursPerDay: z.number().int().min(1).max(24).optional(),
    minRestHours: z.number().int().min(0).max(24).optional(),
    breakWarningHours: z.number().min(0).max(24).optional(),
    drivingRestOverridePolicy: z.enum(['block', 'allow_with_reason']).optional(),
    licenseWarningDays: z.number().int().min(0).max(365).optional(),
    unassignedAlertHours: z.number().int().min(0).max(168).optional(),
    assignmentApprovalRequired: z.boolean().optional(),
    holdDefaultMinutes: z.number().int().min(15).max(1440).optional(),
    holdMaxHours: z.number().int().min(1).max(168).optional(),
    driverReceiptReminderHours: z.number().int().min(0).max(168).optional(),
    driverReceiptEscalationHours: z.number().int().min(0).max(168).optional(),
    dualDriverAllowancePolicy: z.enum(['split', 'full_both', 'first_only']).optional(),
    cancelledLegTurnPolicy: z.enum(['return_turn', 'keep']).optional(),
    vehicleChecklist: z
      .array(
        z.object({
          key: z.string().min(1).max(50),
          label: z.string().min(1).max(100),
          labelAr: z.string().min(1).max(100),
          critical: z.boolean(),
        })
      )
      .max(30)
      .optional(),
    vatRate: z.number().min(0).max(100).optional(),
    priceIncludesVat: z.boolean().optional(),
    sellerLegalName: z.string().max(255).nullable().optional(),
    sellerVatNumber: z.string().max(50).nullable().optional(),
    sellerAddress: z.string().max(1000).nullable().optional(),
    sellerLogoUrl: z.string().max(500).nullable().optional(),
    fatooraApiUrl: z.string().max(500).nullable().optional(),
    fatooraClientId: z.string().max(255).nullable().optional(),
    fatooraClientSecret: z.string().max(500).nullable().optional(),
    fatooraEnvironment: z.enum(['sandbox', 'production']).optional(),
    timezone: z.string().min(1).max(100).optional(),
  })
  .strict();

export const companySettingsPatchSchema = z
  .object({
    trip: tripSettingsPatchSchema.optional(),
  })
  .strict();

export type CompanySettingsPatch = z.infer<typeof companySettingsPatchSchema>;
export type TripSettingsPatch = z.infer<typeof tripSettingsPatchSchema>;
