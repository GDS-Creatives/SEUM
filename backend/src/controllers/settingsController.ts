import { Request, Response, NextFunction } from 'express';
import { companySettingsPatchSchema } from '../validators/settings';
import * as companySettingsService from '../services/companySettingsService';
import { sendSuccess } from '../utils/response';

/**
 * C1 (13 Dec report): seller and ZATCA/Fatoora details belong to the SEUM
 * Super Admin, not the company admin. They are edited on the Companies screen
 * and only displayed (read-only) in Company Settings, so this endpoint drops
 * them for anyone without `super_admin` — defense in depth behind the
 * read-only UI. Invoice PDF / QR / XML keep reading the stored values.
 */
export const SUPER_ADMIN_ONLY_SETTINGS = [
  'sellerLegalName',
  'sellerVatNumber',
  'sellerAddress',
  'sellerLogoUrl',
  'fatooraApiUrl',
  'fatooraClientId',
  'fatooraClientSecret',
  'fatooraEnvironment',
] as const;

export function stripSuperAdminOnlyFields<T extends Record<string, unknown>>(
  patch: T | undefined,
  roles: string[] | undefined
): T | undefined {
  if (!patch) return patch;
  if (roles?.includes('super_admin')) return patch;

  const cleaned: Record<string, unknown> = { ...patch };
  for (const field of SUPER_ADMIN_ONLY_SETTINGS) delete cleaned[field];
  return cleaned as T;
}

function redactFatooraClientSecret(settings: { trip: companySettingsService.TripSettings }) {
  // B17(2): never return the secret itself — only whether one is configured.
  return {
    ...settings,
    trip: {
      ...settings.trip,
      fatooraClientSecret: null,
      fatooraClientSecretSet: Boolean(settings.trip?.fatooraClientSecret),
    },
  };
}

export async function getCompanySettings(req: Request, res: Response, next: NextFunction) {
  try {
    const settings = await companySettingsService.getCompanySettings(req.user!.tenantId);
    return sendSuccess(res, redactFatooraClientSecret(settings));
  } catch (err) {
    return next(err);
  }
}

export async function updateCompanySettings(req: Request, res: Response, next: NextFunction) {
  try {
    const body = companySettingsPatchSchema.parse(req.body);
    const trip = stripSuperAdminOnlyFields(body.trip, req.user!.roles);
    const settings = await companySettingsService.updateCompanySettings(
      req.user!.tenantId,
      trip,
      req.user!.userId
    );
    return sendSuccess(res, redactFatooraClientSecret(settings), 'Company settings updated');
  } catch (err) {
    return next(err);
  }
}
