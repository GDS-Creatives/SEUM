import fs from 'fs';
import path from 'path';
import { queryOne } from '../db';
import { getUploadTenantId, isSafeUploadFilename } from '../services/uploadService';
import { downloadUpload } from '../controllers/uploadController';
import uploadsRouter from '../routes/uploads';

jest.mock('../db', () => ({ queryOne: jest.fn() }));
jest.mock('fs', () => ({ existsSync: jest.fn() }));

const mockQ1 = queryOne as jest.Mock;
const mockExists = fs.existsSync as jest.Mock;
const TID = 'tenant-1';

function reqFor(filename = 'receipt.pdf', user: any = { userId: 'u1', tenantId: TID, roles: ['company_admin'] }) {
  return { params: { filename }, user } as any;
}

function resMock() {
  return {
    setHeader: jest.fn(),
    sendFile: jest.fn((_path: string, cb: (err?: any) => void) => cb()),
  } as any;
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe('upload ownership', () => {
  it('resolves a freshly uploaded vehicle check photo before any check row exists', async () => {
    mockQ1.mockResolvedValueOnce({ tenant_id: TID });
    await expect(getUploadTenantId('photo-1.jpg')).resolves.toBe(TID);
    expect(mockQ1).toHaveBeenCalledTimes(1);
    expect(mockQ1).toHaveBeenCalledWith(
      'SELECT tenant_id AS tenant_id FROM upload_uploads WHERE upload_uploads.url = $1 LIMIT 1',
      ['/uploads/photo-1.jpg']
    );
  });

  it('resolves the tenant that owns an uploaded receipt', async () => {
    mockQ1
      .mockResolvedValueOnce(null) // upload_uploads
      .mockResolvedValueOnce({ tenant_id: TID }); // expenses
    await expect(getUploadTenantId('receipt.pdf')).resolves.toBe(TID);
    expect(mockQ1).toHaveBeenNthCalledWith(
      2,
      'SELECT tenant_id AS tenant_id FROM expenses WHERE expenses.receipt_url = $1 LIMIT 1',
      ['/uploads/receipt.pdf']
    );
  });

  it('resolves a driver document through its driver tenant', async () => {
    mockQ1
      .mockResolvedValueOnce(null) // upload_uploads
      .mockResolvedValueOnce(null) // expenses
      .mockResolvedValueOnce(null) // fuel_logs
      .mockResolvedValueOnce({ tenant_id: TID }); // driver_documents joined to drivers
    await expect(getUploadTenantId('licence.pdf')).resolves.toBe(TID);
    expect(mockQ1).toHaveBeenNthCalledWith(
      4,
      'SELECT d.tenant_id AS tenant_id FROM driver_documents JOIN drivers d ON d.id = driver_documents.driver_id WHERE driver_documents.file_url = $1 LIMIT 1',
      ['/uploads/licence.pdf']
    );
  });

  it('falls back to vehicle_checks JSONB photo references', async () => {
    mockQ1.mockImplementation((sql: string) =>
      Promise.resolve(String(sql).includes('FROM vehicle_checks') ? { tenant_id: TID } : null)
    );
    await expect(getUploadTenantId('legacy-photo.jpg')).resolves.toBe(TID);
    const lastCall = mockQ1.mock.calls[mockQ1.mock.calls.length - 1];
    expect(String(lastCall[0])).toContain('FROM vehicle_checks');
    expect(String(lastCall[0])).toContain("it->>'photoUrl' = $1");
    expect(lastCall[1]).toEqual(['/uploads/legacy-photo.jpg']);
  });

  it('returns null for an unknown filename instead of throwing', async () => {
    mockQ1.mockResolvedValue(null);
    await expect(getUploadTenantId('missing.pdf')).resolves.toBeNull();
  });

  it('skips an optional source whose schema column is missing', async () => {
    const missingColumn = Object.assign(new Error('column "tenant_id" does not exist'), { code: '42703' });
    mockQ1
      .mockRejectedValueOnce(missingColumn)
      .mockResolvedValueOnce({ tenant_id: TID });
    await expect(getUploadTenantId('receipt.pdf')).resolves.toBe(TID);
  });

  it('rejects traversal and unsafe filenames', () => {
    expect(isSafeUploadFilename('receipt.pdf')).toBe(true);
    expect(isSafeUploadFilename('../.env')).toBe(false);
    expect(isSafeUploadFilename('folder/receipt.pdf')).toBe(false);
    expect(isSafeUploadFilename('folder\\receipt.pdf')).toBe(false);
  });
});

describe('authenticated upload download', () => {
  it('rejects anonymous requests', async () => {
    const next = jest.fn();
    await downloadUpload(reqFor('receipt.pdf', null), resMock(), next);
    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 401 });
    expect(mockQ1).not.toHaveBeenCalled();
  });

  it('allows a user from the owning tenant', async () => {
    mockQ1.mockResolvedValueOnce({ tenant_id: TID });
    mockExists.mockReturnValue(true);
    const res = resMock();
    const next = jest.fn();

    await downloadUpload(reqFor(), res, next);

    // B11: files must never be shared-cacheable (no "public" caching header).
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(res.sendFile).toHaveBeenCalledWith(expect.stringContaining('receipt.pdf'), expect.any(Function));
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a user from another tenant', async () => {
    mockQ1.mockResolvedValueOnce({ tenant_id: 'tenant-2' });
    const next = jest.fn();

    await downloadUpload(reqFor(), resMock(), next);

    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 403 });
  });

  it('returns 404 for an unknown file', async () => {
    mockQ1.mockResolvedValue(null);
    const next = jest.fn();

    await downloadUpload(reqFor(), resMock(), next);

    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 404 });
  });

  it('returns 404 when the physical file is missing', async () => {
    mockQ1.mockResolvedValueOnce({ tenant_id: TID });
    mockExists.mockReturnValue(false);
    const next = jest.fn();

    await downloadUpload(reqFor(), resMock(), next);

    expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 404 });
  });
});

describe('uploads route wiring regression', () => {
  it('requires authenticate on every /uploads route', () => {
    const routes = (uploadsRouter as any).stack.filter((layer: any) => layer.route);
    expect(routes.length).toBeGreaterThan(0);

    for (const layer of routes) {
      const handlerNames = layer.route.stack.map((s: any) => s.name);
      expect(handlerNames).toContain('authenticate');
    }
  });

  it('never serves the uploads directory with express.static', () => {
    const indexSource = (jest.requireActual('fs') as typeof fs).readFileSync(
      path.join(__dirname, '..', 'index.ts'),
      'utf8'
    );
    // The only /uploads mount must be the authenticated router.
    const staticMounts = indexSource
      .split('\n')
      .filter((line) => line.includes('/uploads') && line.includes('express.static'));
    expect(staticMounts).toEqual([]);
    expect(indexSource).toContain("app.use('/uploads', uploadRoutes)");
  });
});
