import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import * as authService from '../services/authService';
import { getTripSettings, updateCompanySettings } from '../services/companySettingsService';
import type { TripSettingsPatch } from '../validators/settings';
import { sendSuccess } from '../utils/response';
import { NotFoundError } from '../utils/errors';

const companySettingsSchema = {
  // Seller and Fatoora/ZATCA details are managed per company by Super Admin.
  sellerLegalName: z.string().max(255).nullable().optional(),
  sellerVatNumber: z.string().max(50).nullable().optional(),
  sellerAddress: z.string().max(1000).nullable().optional(),
  sellerLogoUrl: z.string().max(500).nullable().optional(),
  fatooraApiUrl: z.string().max(500).nullable().optional(),
  fatooraClientId: z.string().max(255).nullable().optional(),
  fatooraClientSecret: z.string().max(500).nullable().optional(),
  fatooraEnvironment: z.enum(['sandbox', 'production']).optional(),
};

const companyTextSettingsFields = [
  'sellerLegalName',
  'sellerVatNumber',
  'sellerAddress',
  'sellerLogoUrl',
  'fatooraApiUrl',
  'fatooraClientId',
  'fatooraClientSecret',
] as const;

const companySettingsFields = [...companyTextSettingsFields, 'fatooraEnvironment'] as const;

type CompanyTextSettingsField = typeof companyTextSettingsFields[number];
type CompanySettingsInput = Partial<Record<CompanyTextSettingsField, string | null>> & {
  fatooraEnvironment?: 'sandbox' | 'production';
};
type TenantSettingsPatch = CompanySettingsInput & Pick<TripSettingsPatch, 'fatooraEnvironment'>;

function settingsPatchFrom(data: CompanySettingsInput, mode: 'create' | 'update'): TenantSettingsPatch {
  const patch: TenantSettingsPatch = {};
  for (const field of companyTextSettingsFields) {
    const value = data[field];
    if (value === undefined) continue;
    if (mode === 'create' && (value === null || value === '')) continue;
    // A blank password input means "keep the current secret", never replace
    // it with an empty string. Non-empty values set or replace the secret.
    if (field === 'fatooraClientSecret' && value === '') continue;
    patch[field] = value;
  }
  if (data.fatooraEnvironment !== undefined) {
    patch.fatooraEnvironment = data.fatooraEnvironment;
  }
  return patch;
}

const createTenantSchema = z.object({
  name: z.string().min(1, 'Tenant name is required'),
  contactEmail: z.string().email(),
  contactPhone: z.string().optional(),
  domain: z.string().optional(),
  subscriptionTier: z.string().optional(),
  ...companySettingsSchema,
});

const updateTenantSchema = z.object({
  name: z.string().min(1).optional(),
  contactEmail: z.string().email().optional(),
  contactPhone: z.string().optional(),
  domain: z.string().optional(),
  subscriptionTier: z.string().optional(),
  planId: z.string().uuid().optional(),
  billingCycle: z.enum(['monthly', 'yearly']).optional(),
  billingEmail: z.string().email().optional(),
  subscriptionRenewalDate: z.string().optional(),
  isActive: z.boolean().optional(),
  ...companySettingsSchema,
});

function sellerFromSettings(settings: Awaited<ReturnType<typeof getTripSettings>>) {
  return {
    legalName: settings.sellerLegalName,
    vatNumber: settings.sellerVatNumber,
    address: settings.sellerAddress,
    logoUrl: settings.sellerLogoUrl,
  };
}

function fatooraFromSettings(settings: Awaited<ReturnType<typeof getTripSettings>>) {
  return {
    apiUrl: settings.fatooraApiUrl,
    clientId: settings.fatooraClientId,
    // Never return the stored credential to the browser. The edit form starts
    // blank and accepts a non-empty value when the secret needs replacing.
    hasClientSecret: Boolean(settings.fatooraClientSecret),
    environment: settings.fatooraEnvironment,
  };
}

export async function createTenant(req: Request, res: Response, next: NextFunction) {
  try {
    const data = createTenantSchema.parse(req.body);
    const tenant = await authService.createTenant(data.name, data.contactEmail, data.contactPhone);

    const settingsPatch = settingsPatchFrom(data, 'create');
    if (Object.keys(settingsPatch).length > 0) {
      await updateCompanySettings(tenant.id, settingsPatch, req.user!.id);
    }

    return sendSuccess(res, tenant, 'Tenant created successfully', undefined, 201);
  } catch (err) {
    next(err);
  }
}

export async function listTenants(req: Request, res: Response, next: NextFunction) {
  try {
    const isActive = req.query.isActive !== undefined ? req.query.isActive === 'true' : undefined;
    const tenants = await authService.listTenants(isActive);
    return sendSuccess(res, tenants, 'Tenants retrieved');
  } catch (err) {
    next(err);
  }
}

export async function getTenant(req: Request, res: Response, next: NextFunction) {
  try {
    const tenant = await authService.getTenantById(req.params.id);
    if (!tenant) {
      return next(new NotFoundError('Tenant not found'));
    }
    const settings = await getTripSettings(req.params.id);
    return sendSuccess(
      res,
      { ...tenant, seller: sellerFromSettings(settings), fatoora: fatooraFromSettings(settings) },
      'Tenant retrieved'
    );
  } catch (err) {
    next(err);
  }
}

export async function updateTenant(req: Request, res: Response, next: NextFunction) {
  try {
    const data = updateTenantSchema.parse(req.body);
    const settingsPatch = settingsPatchFrom(data, 'update');
    const tenantData = { ...data };
    for (const field of companySettingsFields) delete (tenantData as any)[field];

    const tenant = await authService.updateTenant(req.params.id, tenantData);
    if (!tenant) {
      return next(new NotFoundError('Tenant not found'));
    }
    if (Object.keys(settingsPatch).length > 0) {
      await updateCompanySettings(req.params.id, settingsPatch, req.user!.id);
    }
    const settings = await getTripSettings(req.params.id);
    return sendSuccess(
      res,
      { ...tenant, seller: sellerFromSettings(settings), fatoora: fatooraFromSettings(settings) },
      'Tenant updated'
    );
  } catch (err) {
    next(err);
  }
}

export async function deleteTenant(req: Request, res: Response, next: NextFunction) {
  try {
    const tenant = await authService.softDeleteTenant(req.params.id);
    if (!tenant) {
      return next(new NotFoundError('Tenant not found'));
    }
    return sendSuccess(res, tenant, 'Tenant deactivated');
  } catch (err) {
    next(err);
  }
}

export async function hardDeleteTenant(req: Request, res: Response, next: NextFunction) {
  try {
    const deleted = await authService.hardDeleteTenant(req.params.id);
    if (!deleted) {
      return next(new NotFoundError('Tenant not found'));
    }
    return sendSuccess(res, null, 'Tenant permanently deleted');
  } catch (err) {
    next(err);
  }
}
