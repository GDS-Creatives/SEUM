import path from 'path';
import fs from 'fs';
import type { Request, Response, NextFunction } from 'express';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '../utils/errors';
import { getUploadTenantId, isSafeUploadFilename } from '../services/uploadService';

const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');

export async function downloadUpload(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.user) throw new UnauthorizedError('Authentication required');

    const filename = String(req.params.filename || '');
    if (!isSafeUploadFilename(filename)) throw new NotFoundError('File not found');

    const ownerTenantId = await getUploadTenantId(filename);
    if (!ownerTenantId) throw new NotFoundError('File not found');

    const isSuperAdmin = req.user.roles?.includes('super_admin');
    if (!isSuperAdmin && ownerTenantId !== req.user.tenantId) {
      throw new ForbiddenError('You do not have access to this file');
    }

    const filePath = path.resolve(UPLOAD_DIR, filename);
    if (!filePath.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(filePath)) {
      throw new NotFoundError('File not found');
    }

    res.sendFile(filePath, (err) => {
      if (err) next(err);
    });
  } catch (err) {
    next(err);
  }
}
