import { updateCompanySettings as handler, stripSuperAdminOnlyFields } from '../controllers/settingsController';
import * as companySettingsService from '../services/companySettingsService';

jest.mock('../services/companySettingsService', () => ({
  getCompanySettings: jest.fn(),
  updateCompanySettings: jest.fn(),
}));

const mockUpdate = companySettingsService.updateCompanySettings as jest.Mock;

function fakeRes() {
  const res: any = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

function fakeReq(body: any, roles: string[]) {
  return {
    body,
    user: { tenantId: 'tenant-1', userId: 'user-1', roles },
  } as any;
}

beforeEach(() => {
  jest.resetAllMocks();
  mockUpdate.mockResolvedValue({ trip: {} });
});

describe('C1 — seller and ZATCA details are Super Admin only', () => {
  it('strips seller and Fatoora fields for a company admin', () => {
    const stripped = stripSuperAdminOnlyFields(
      {
        vatRate: 15,
        sellerLegalName: 'SEUM Transport LLC',
        sellerVatNumber: '300000000000003',
        sellerAddress: 'Riyadh',
        sellerLogoUrl: 'https://x/logo.png',
        fatooraApiUrl: 'https://gw',
        fatooraClientId: 'cid',
        fatooraClientSecret: 'secret',
        fatooraEnvironment: 'sandbox',
      } as any,
      ['company_admin'],
    );

    expect(stripped).toEqual({ vatRate: 15 });
  });

  it('keeps the fields for a super admin', () => {
    const patch = { sellerLegalName: 'SEUM Transport LLC', vatRate: 15 } as any;
    expect(stripSuperAdminOnlyFields(patch, ['super_admin'])).toEqual(patch);
  });

  it('handles an empty patch', () => {
    expect(stripSuperAdminOnlyFields(undefined, ['company_admin'])).toBeUndefined();
  });

  it('drops the restricted fields before the service write (company admin)', async () => {
    const res = fakeRes();
    const next = jest.fn();

    await handler(
      fakeReq({ trip: { vatRate: 20, sellerLegalName: 'Hacked Co', fatooraClientId: 'evil' } }, ['company_admin']),
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledWith(
      'tenant-1',
      { vatRate: 20 },
      'user-1',
    );
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('lets a super admin write the restricted fields', async () => {
    const res = fakeRes();
    const next = jest.fn();

    await handler(
      fakeReq({ trip: { sellerLegalName: 'SEUM Transport LLC', fatooraEnvironment: 'production' } }, ['super_admin']),
      res,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledWith(
      'tenant-1',
      { sellerLegalName: 'SEUM Transport LLC', fatooraEnvironment: 'production' },
      'user-1',
    );
  });
});
