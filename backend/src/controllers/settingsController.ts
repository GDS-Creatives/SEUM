import { Request, Response, NextFunction } from 'express';
import { companySettingsPatchSchema } from '../validators/settings';
import * as companySettingsService from '../services/companySettingsService';
import { sendSuccess } from '../utils/response';

export async function getCompanySettings(req: Request, res: Response, next: NextFunction) {
  try {
    const settings = await companySettingsService.getCompanySettings(req.user!.tenantId);
    return sendSuccess(res, settings);
  } catch (err) {
    return next(err);
  }
}

export async function updateCompanySettings(req: Request, res: Response, next: NextFunction) {
  try {
    const body = companySettingsPatchSchema.parse(req.body);
    const settings = await companySettingsService.updateCompanySettings(
      req.user!.tenantId,
      body.trip,
      req.user!.userId
    );
    return sendSuccess(res, settings, 'Company settings updated');
  } catch (err) {
    return next(err);
  }
}
