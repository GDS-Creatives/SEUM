import { query, queryOne } from '../db';
import type { TripSettingsPatch } from '../validators/settings';

export interface TripSettings {
  /** Airport exit buffer after landing, keyed by airport code, plus a fallback. */
  exitBufferMin: Record<string, number>;
  /** Minutes before departure the passenger must be at the airport. */
  checkInMin: { international: number; domestic: number };
  /** Minutes buffer before departure: international / domestic. */
  departureBufferMin: { international: number; domestic: number };
  /** Usable seats per vehicle type. */
  seatCapacity: Record<string, number>;
  /** How early a leg may be started before pickup. */
  legStartWindowMin: number;
  maxDrivingHoursPerDay: number;
  minRestHours: number;
  breakWarningHours: number;
  /** Block driving/rest violations, or permit them only with a written reason. */
  drivingRestOverridePolicy: 'block' | 'allow_with_reason';
  licenseWarningDays: number;
  unassignedAlertHours: number;
  /** D17: assignments must be proposed and approved before drivers are notified. */
  assignmentApprovalRequired: boolean;
  /** D13: default temporary vehicle hold duration (minutes) and maximum (hours). */
  holdDefaultMinutes: number;
  holdMaxHours: number;
  /** D27: remind the driver before pickup, then alert the office if still not received. */
  driverReceiptReminderHours: number;
  driverReceiptEscalationHours: number;
  /** D20: allowance policy when a slot has two drivers. */
  dualDriverAllowancePolicy: 'split' | 'full_both' | 'first_only';
  /** D21: whether a cancelled leg hands the driver's turn back. */
  cancelledLegTurnPolicy: 'return_turn' | 'keep';
  /** D28: driver daily vehicle check items (editable by the company). */
  vehicleChecklist: Array<{ key: string; label: string; labelAr: string; critical: boolean }>;
  /** Default VAT percentage for new invoice lines. */
  vatRate: number;
  /** Whether selling prices include VAT (per company). */
  priceIncludesVat: boolean;
  /** Seller details used on tax invoices and ZATCA payloads. */
  sellerLegalName: string | null;
  sellerVatNumber: string | null;
  sellerAddress: string | null;
  sellerLogoUrl: string | null;
  /** Optional Fatoora integration settings (per company). */
  fatooraApiUrl: string | null;
  fatooraClientId: string | null;
  fatooraClientSecret: string | null;
  fatooraEnvironment: 'sandbox' | 'production';
  timezone: string;
}

export const DEFAULT_TRIP_SETTINGS: TripSettings = {
  exitBufferMin: { JED: 90, MED: 60, default: 60 },
  checkInMin: { international: 240, domestic: 120 },
  departureBufferMin: { international: 240, domestic: 120 },
  seatCapacity: { Bus: 45, Coaster: 22, Hiace: 11, Staria: 8, GMC: 6, Sedan: 4 },
  legStartWindowMin: 180,
  maxDrivingHoursPerDay: 10,
  minRestHours: 8,
  breakWarningHours: 4.5,
  drivingRestOverridePolicy: 'allow_with_reason',
  licenseWarningDays: 30,
  unassignedAlertHours: 12,
  assignmentApprovalRequired: false,
  holdDefaultMinutes: 120,
  holdMaxHours: 24,
  driverReceiptReminderHours: 12,
  driverReceiptEscalationHours: 4,
  dualDriverAllowancePolicy: 'split',
  cancelledLegTurnPolicy: 'return_turn',
  vehicleChecklist: [
    { key: 'tyres', label: 'Tyres', labelAr: 'الإطارات', critical: false },
    { key: 'brakes', label: 'Brakes', labelAr: 'الفرامل', critical: true },
    { key: 'lights', label: 'Lights', labelAr: 'الأنوار', critical: false },
    { key: 'ac', label: 'Air conditioning', labelAr: 'التكييف', critical: false },
    { key: 'doors', label: 'Doors', labelAr: 'الأبواب', critical: false },
    { key: 'fire_extinguisher', label: 'Fire extinguisher', labelAr: 'طفاية الحريق', critical: false },
    { key: 'first_aid_kit', label: 'First-aid kit', labelAr: 'حقيبة الإسعافات', critical: false },
    { key: 'cleanliness', label: 'Cleanliness', labelAr: 'النظافة', critical: false },
  ],
  vatRate: 15,
  priceIncludesVat: false,
  sellerLegalName: null,
  sellerVatNumber: null,
  sellerAddress: null,
  sellerLogoUrl: null,
  fatooraApiUrl: null,
  fatooraClientId: null,
  fatooraClientSecret: null,
  fatooraEnvironment: 'sandbox',
  timezone: 'Asia/Riyadh',
};

const TRIP_SETTINGS_KEY = 'trip';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Merge a stored/patch value over the defaults. Unknown keys are kept (seat
 * types and airport codes are data, not schema), while missing keys fall back
 * to the default so a later default change reaches every tenant.
 */
export function mergeTripSettings(
  base: TripSettings,
  patch: TripSettingsPatch | Record<string, unknown> | null | undefined
): TripSettings {
  if (!patch) return { ...base, exitBufferMin: { ...base.exitBufferMin }, checkInMin: { ...base.checkInMin }, seatCapacity: { ...base.seatCapacity } };

  return {
    exitBufferMin: isPlainObject(patch.exitBufferMin)
      ? { ...base.exitBufferMin, ...(patch.exitBufferMin as Record<string, number>) }
      : { ...base.exitBufferMin },
    checkInMin: isPlainObject(patch.checkInMin)
      ? { ...base.checkInMin, ...(patch.checkInMin as Partial<TripSettings['checkInMin']>) }
      : { ...base.checkInMin },
    departureBufferMin: isPlainObject(patch.departureBufferMin)
      ? { ...base.departureBufferMin, ...(patch.departureBufferMin as Partial<TripSettings['departureBufferMin']>) }
      : { ...base.departureBufferMin },
    seatCapacity: isPlainObject(patch.seatCapacity)
      ? { ...base.seatCapacity, ...(patch.seatCapacity as Record<string, number>) }
      : { ...base.seatCapacity },
    legStartWindowMin:
      typeof patch.legStartWindowMin === 'number' ? patch.legStartWindowMin : base.legStartWindowMin,
    maxDrivingHoursPerDay:
      typeof patch.maxDrivingHoursPerDay === 'number'
        ? patch.maxDrivingHoursPerDay
        : base.maxDrivingHoursPerDay,
    minRestHours: typeof patch.minRestHours === 'number' ? patch.minRestHours : base.minRestHours,
    breakWarningHours:
      typeof patch.breakWarningHours === 'number' ? patch.breakWarningHours : base.breakWarningHours,
    drivingRestOverridePolicy:
      patch.drivingRestOverridePolicy === 'block' || patch.drivingRestOverridePolicy === 'allow_with_reason'
        ? patch.drivingRestOverridePolicy
        : base.drivingRestOverridePolicy,
    licenseWarningDays:
      typeof patch.licenseWarningDays === 'number' ? patch.licenseWarningDays : base.licenseWarningDays,
    unassignedAlertHours:
      typeof patch.unassignedAlertHours === 'number'
        ? patch.unassignedAlertHours
        : base.unassignedAlertHours,
    assignmentApprovalRequired:
      typeof patch.assignmentApprovalRequired === 'boolean'
        ? patch.assignmentApprovalRequired
        : base.assignmentApprovalRequired,
    holdDefaultMinutes:
      typeof patch.holdDefaultMinutes === 'number' ? patch.holdDefaultMinutes : base.holdDefaultMinutes,
    holdMaxHours: typeof patch.holdMaxHours === 'number' ? patch.holdMaxHours : base.holdMaxHours,
    driverReceiptReminderHours:
      typeof patch.driverReceiptReminderHours === 'number'
        ? patch.driverReceiptReminderHours
        : base.driverReceiptReminderHours,
    driverReceiptEscalationHours:
      typeof patch.driverReceiptEscalationHours === 'number'
        ? patch.driverReceiptEscalationHours
        : base.driverReceiptEscalationHours,
    dualDriverAllowancePolicy:
      patch.dualDriverAllowancePolicy === 'split'
      || patch.dualDriverAllowancePolicy === 'full_both'
      || patch.dualDriverAllowancePolicy === 'first_only'
        ? patch.dualDriverAllowancePolicy
        : base.dualDriverAllowancePolicy,
    cancelledLegTurnPolicy:
      patch.cancelledLegTurnPolicy === 'return_turn' || patch.cancelledLegTurnPolicy === 'keep'
        ? patch.cancelledLegTurnPolicy
        : base.cancelledLegTurnPolicy,
    vehicleChecklist: Array.isArray(patch.vehicleChecklist)
      ? (patch.vehicleChecklist as TripSettings['vehicleChecklist'])
      : base.vehicleChecklist,
    vatRate: typeof patch.vatRate === 'number' ? patch.vatRate : base.vatRate,
    priceIncludesVat: typeof patch.priceIncludesVat === 'boolean' ? patch.priceIncludesVat : base.priceIncludesVat,
    sellerLegalName: typeof patch.sellerLegalName === 'string' ? patch.sellerLegalName : base.sellerLegalName,
    sellerVatNumber: typeof patch.sellerVatNumber === 'string' ? patch.sellerVatNumber : base.sellerVatNumber,
    sellerAddress: typeof patch.sellerAddress === 'string' ? patch.sellerAddress : base.sellerAddress,
    sellerLogoUrl: typeof patch.sellerLogoUrl === 'string' ? patch.sellerLogoUrl : base.sellerLogoUrl,
    fatooraApiUrl: typeof patch.fatooraApiUrl === 'string' ? patch.fatooraApiUrl : base.fatooraApiUrl,
    fatooraClientId: typeof patch.fatooraClientId === 'string' ? patch.fatooraClientId : base.fatooraClientId,
    // Blank/null secret fields mean "unchanged" so redacted API responses and
    // blank edit forms cannot accidentally erase the configured credential.
    fatooraClientSecret:
      typeof patch.fatooraClientSecret === 'string' && patch.fatooraClientSecret.length > 0
        ? patch.fatooraClientSecret
        : base.fatooraClientSecret,
    fatooraEnvironment: patch.fatooraEnvironment === 'production' || patch.fatooraEnvironment === 'sandbox'
      ? patch.fatooraEnvironment
      : base.fatooraEnvironment,
    timezone: typeof patch.timezone === 'string' ? patch.timezone : base.timezone,
  };
}

export async function getTripSettings(tenantId: string): Promise<TripSettings> {
  const row = await queryOne<{ value: Record<string, unknown> | null }>(
    `SELECT value FROM company_settings WHERE tenant_id = $1 AND setting_key = $2`,
    [tenantId, TRIP_SETTINGS_KEY]
  );
  return mergeTripSettings(DEFAULT_TRIP_SETTINGS, row?.value ?? null);
}

export async function getCompanySettings(tenantId: string): Promise<{ trip: TripSettings }> {
  return { trip: await getTripSettings(tenantId) };
}

export async function updateCompanySettings(
  tenantId: string,
  patch: TripSettingsPatch | undefined,
  userId: string
): Promise<{ trip: TripSettings }> {
  const current = await getTripSettings(tenantId);
  const merged = mergeTripSettings(current, patch);

  await query(
    `INSERT INTO company_settings (tenant_id, setting_key, value, updated_by)
     VALUES ($1, $2, $3::jsonb, $4)
     ON CONFLICT (tenant_id, setting_key)
     DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [tenantId, TRIP_SETTINGS_KEY, JSON.stringify(merged), userId]
  );

  return { trip: merged };
}

/** Airport exit buffer: exact code when configured, otherwise the default. */
export function resolveExitBuffer(settings: TripSettings, airportCode: string | null | undefined): number {
  if (airportCode) {
    const code = airportCode.trim().toUpperCase();
    if (typeof settings.exitBufferMin[code] === 'number') return settings.exitBufferMin[code];
  }
  return settings.exitBufferMin.default;
}

/** Check-in minutes for an international or domestic departure. */
export function resolveCheckIn(settings: TripSettings, international: boolean): number {
  return international ? settings.checkInMin.international : settings.checkInMin.domestic;
}

/** Departure buffer minutes for an international or domestic departure. */
export function resolveDepartureBuffer(settings: TripSettings, international: boolean): number {
  return international ? settings.departureBufferMin.international : settings.departureBufferMin.domestic;
}

/**
 * Usable seats for a vehicle type. Matches case-insensitively and ignores
 * spaces/punctuation so "coaster" and "Coaster " resolve to the same row.
 */
export function resolveSeatCapacity(settings: TripSettings, vehicleType: string | null | undefined): number | null {
  if (!vehicleType) return null;
  const normalize = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const wanted = normalize(vehicleType);
  for (const [name, seats] of Object.entries(settings.seatCapacity)) {
    if (normalize(name) === wanted) return seats;
  }
  return null;
}
