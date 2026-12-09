import fs from 'fs';
import { queryOne } from '../db';
import { getUploadTenantId, isSafeUploadFilename } from '../services/uploadService';
import { downloadUpload } from '../controllers/uploadController';

jest.mock('../db', () => ({ queryOne: jest.fn() }));
jest.mock('fs', () => ({ existsSync: jest.fn() }));

const mockQ1 = queryOne as jest.Mock;
const mockExists = fs.existsSync as jest.Mock;
const TID = 'tenant-1';

function reqFor(filename = 'receipt.pdf', user: any = { userId: 'u1', tenantId: TID, roles: ['company_admin'] }) {
  return { params: { filename }, user } as any;
}

function resMock() {
  return { sendFile: jest.fn((_path: string, cb: (err?: any) => void) => cb()) } as any;
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe('upload ownership', () => {
  it('resolves the tenant that owns an uploaded receipt', async () => {
    mockQ1.mockResolvedValueOnce({ tenant_id: TID });
    await expect(getUploadTenantId('receipt.pdf')).resolves.toBe(TID);
    expect(mockQ1).toHaveBeenCalledWith(
      'SELECT tenant_id FROM expenses WHERE receipt_url = $1 LIMIT 1',
      ['/uploads/receipt.pdf']
    );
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
