import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import * as authService from '../services/authService';
import { getTripSettings, updateCompanySettings } from '../services/companySettingsService';
import { sendSuccess } from '../utils/response';
import { NotFoundError } from '../utils/errors';

const sellerDetailFields = [
  'sellerLegalName',
  'sellerVatNumber',
  'sellerAddress',
  'sellerLogoUrl',
] as const;

type SellerDetailField = typeof sellerDetailFields[number];

const createTenantSchema = z.object({
  name: z.string().min(1, 'Tenant name is required'),
  contactEmail: z.string().email(),
  contactPhone: z.string().optional(),
  domain: z.string().optional(),
  subscriptionTier: z.string().optional(),
  // Seller details used on tax invoices; the super admin enters these for
  // each company instead of asking the company to configure them.
  sellerLegalName: z.string().max(255).nullable().optional(),
  sellerVatNumber: z.string().max(50).nullable().optional(),
  sellerAddress: z.string().max(1000).nullable().optional(),
  sellerLogoUrl: z.string().max(500).nullable().optional(),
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
  // Seller details used on tax invoices; the super admin enters these for
  // each company instead of asking the company to configure them.
  sellerLegalName: z.string().max(255).nullable().optional(),
  sellerVatNumber: z.string().max(50).nullable().optional(),
  sellerAddress: z.string().max(1000).nullable().optional(),
  sellerLogoUrl: z.string().max(500).nullable().optional(),
});

function sellerFromSettings(settings: Awaited<ReturnType<typeof getTripSettings>>) {
  return {
    legalName: settings.sellerLegalName,
    vatNumber: settings.sellerVatNumber,
    address: settings.sellerAddress,
    logoUrl: settings.sellerLogoUrl,
  };
}

export async function createTenant(req: Request, res: Response, next: NextFunction) {
  try {
    const data = createTenantSchema.parse(req.body);
    const tenant = await authService.createTenant(data.name, data.contactEmail, data.contactPhone);

    // Save seller details if provided.
    const sellerPatch: Partial<Record<SellerDetailField, string | null>> = {};
    for (const field of sellerDetailFields) {
      if (data[field] !== undefined && data[field] !== null && data[field] !== '') {
        sellerPatch[field] = data[field] as string | null;
      }
    }
    if (Object.keys(sellerPatch).length > 0) {
      await updateCompanySettings(tenant.id, sellerPatch, req.user!.id);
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
    return sendSuccess(res, { ...tenant, seller: sellerFromSettings(settings) }, 'Tenant retrieved');
  } catch (err) {
    next(err);
  }
}

export async function updateTenant(req: Request, res: Response, next: NextFunction) {
  try {
    const data = updateTenantSchema.parse(req.body);
    const sellerPatch: Partial<Record<SellerDetailField, string | null>> = {};
    for (const field of sellerDetailFields) {
      if (data[field] !== undefined) sellerPatch[field] = data[field] as string | null;
    }
    const tenantData = { ...data };
    for (const field of sellerDetailFields) delete (tenantData as any)[field];

    const tenant = await authService.updateTenant(req.params.id, tenantData);
    if (!tenant) {
      return next(new NotFoundError('Tenant not found'));
    }
    if (Object.keys(sellerPatch).length > 0) {
      await updateCompanySettings(req.params.id, sellerPatch, req.user!.id);
    }
    const settings = await getTripSettings(req.params.id);
    return sendSuccess(res, { ...tenant, seller: sellerFromSettings(settings) }, 'Tenant updated');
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
