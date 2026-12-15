import { getTenant, updateTenant, createTenant } from '../controllers/tenantController';
import * as authService from '../services/authService';
import { getTripSettings, updateCompanySettings } from '../services/companySettingsService';

jest.mock('../services/authService', () => ({
  getTenantById: jest.fn(),
  updateTenant: jest.fn(),
  createTenant: jest.fn(),
}));

jest.mock('../services/companySettingsService', () => ({
  getTripSettings: jest.fn(),
  updateCompanySettings: jest.fn(),
}));

const mockGetTenant = authService.getTenantById as jest.Mock;
const mockUpdateTenant = authService.updateTenant as jest.Mock;
const mockGetSettings = getTripSettings as jest.Mock;
const mockUpdateSettings = updateCompanySettings as jest.Mock;

const TID = 'tenant-1';

function resMock() {
  const res: any = {
    status: jest.fn(() => res),
    json: jest.fn(() => res),
  };
  return res;
}

const tenant = {
  id: TID, name: 'Demo Transport Co', domain: null, contactEmail: 'admin@demo.sa',
  contactPhone: null, subscriptionTier: 'starter', isActive: true,
};

const settings = {
  sellerLegalName: 'Demo Transport Co',
  sellerVatNumber: '300123456700003',
  sellerAddress: 'Riyadh',
  sellerLogoUrl: null,
  fatooraApiUrl: 'https://fatoora.example/api',
  fatooraClientId: 'client-1',
  fatooraClientSecret: 'stored-secret-must-not-leak',
  fatooraEnvironment: 'production',
};

beforeEach(() => {
  jest.resetAllMocks();
  mockGetTenant.mockResolvedValue(tenant);
  mockUpdateTenant.mockResolvedValue(tenant);
  mockGetSettings.mockResolvedValue(settings);
  mockUpdateSettings.mockResolvedValue({ trip: settings });
});

describe('super-admin company seller details', () => {
  it('returns seller details with the tenant', async () => {
    const res = resMock();
    const next = jest.fn();

    await getTenant({ params: { id: TID } } as any, res, next);

    expect(mockGetSettings).toHaveBeenCalledWith(TID);
    expect(res.json.mock.calls[0][0].data.seller).toEqual({
      legalName: 'Demo Transport Co',
      vatNumber: '300123456700003',
      address: 'Riyadh',
      logoUrl: null,
    });
    expect(res.json.mock.calls[0][0].data.fatoora).toEqual({
      apiUrl: 'https://fatoora.example/api',
      clientId: 'client-1',
      hasClientSecret: true,
      environment: 'production',
    });
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain('stored-secret-must-not-leak');
    expect(next).not.toHaveBeenCalled();
  });

  it('saves seller details without passing them to the tenant table', async () => {
    const res = resMock();
    const next = jest.fn();

    await updateTenant({
      params: { id: TID },
      body: {
        name: 'Demo Transport Co',
        sellerLegalName: 'Demo Transport Co',
        sellerVatNumber: '300123456700003',
        sellerAddress: 'Riyadh',
        fatooraApiUrl: 'https://fatoora.example/api',
        fatooraClientId: 'client-1',
        fatooraClientSecret: 'replacement-secret',
        fatooraEnvironment: 'production',
      },
      user: { id: 'super-1' },
    } as any, res, next);

    expect(mockUpdateTenant).toHaveBeenCalledWith(TID, { name: 'Demo Transport Co' });
    expect(mockUpdateSettings).toHaveBeenCalledWith(
      TID,
      {
        sellerLegalName: 'Demo Transport Co',
        sellerVatNumber: '300123456700003',
        sellerAddress: 'Riyadh',
        fatooraApiUrl: 'https://fatoora.example/api',
        fatooraClientId: 'client-1',
        fatooraClientSecret: 'replacement-secret',
        fatooraEnvironment: 'production',
      },
      'super-1',
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('updates only seller details when no tenant field changes', async () => {
    const res = resMock();
    const next = jest.fn();

    await updateTenant({
      params: { id: TID },
      body: { sellerVatNumber: '300999999900003' },
      user: { id: 'super-1' },
    } as any, res, next);

    expect(mockUpdateTenant).toHaveBeenCalledWith(TID, {});
    expect(mockUpdateSettings).toHaveBeenCalledWith(
      TID,
      { sellerVatNumber: '300999999900003' },
      'super-1',
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('keeps the stored Fatoora secret when the edit payload is blank', async () => {
    const res = resMock();
    const next = jest.fn();

    await updateTenant({
      params: { id: TID },
      body: { fatooraClientSecret: '', fatooraEnvironment: 'sandbox' },
      user: { id: 'super-1' },
    } as any, res, next);

    expect(mockUpdateTenant).toHaveBeenCalledWith(TID, {});
    expect(mockUpdateSettings).toHaveBeenCalledWith(
      TID,
      { fatooraEnvironment: 'sandbox' },
      'super-1',
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects an invalid Fatoora environment', async () => {
    const res = resMock();
    const next = jest.fn();

    await updateTenant({
      params: { id: TID },
      body: { fatooraEnvironment: 'staging' },
      user: { id: 'super-1' },
    } as any, res, next);

    expect(next).toHaveBeenCalled();
    expect(mockUpdateTenant).not.toHaveBeenCalled();
    expect(mockUpdateSettings).not.toHaveBeenCalled();
  });

  it('saves seller details on create when provided', async () => {
    const mockCreateTenant = authService.createTenant as jest.Mock;
    mockCreateTenant.mockResolvedValue({ id: 'new-tenant', name: 'New Co', contactEmail: 'a@b.com', contactPhone: null, isActive: true });
    const res = resMock();
    const next = jest.fn();

    await createTenant({
      body: {
        name: 'New Co',
        contactEmail: 'a@b.com',
        sellerLegalName: 'New Co Ltd',
        sellerVatNumber: '300111111100003',
        fatooraApiUrl: 'https://fatoora.example/api',
        fatooraClientId: 'new-client',
        fatooraClientSecret: 'new-secret',
        fatooraEnvironment: 'sandbox',
      },
      user: { id: 'super-1' },
    } as any, res, next);

    expect(mockCreateTenant).toHaveBeenCalledWith('New Co', 'a@b.com', undefined);
    expect(mockUpdateSettings).toHaveBeenCalledWith(
      'new-tenant',
      {
        sellerLegalName: 'New Co Ltd',
        sellerVatNumber: '300111111100003',
        fatooraApiUrl: 'https://fatoora.example/api',
        fatooraClientId: 'new-client',
        fatooraClientSecret: 'new-secret',
        fatooraEnvironment: 'sandbox',
      },
      'super-1',
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('skips seller settings when no seller fields are provided on create', async () => {
    const mockCreateTenant = authService.createTenant as jest.Mock;
    mockCreateTenant.mockResolvedValue({ id: 'new-tenant', name: 'New Co', contactEmail: 'a@b.com', contactPhone: null, isActive: true });
    const res = resMock();
    const next = jest.fn();

    await createTenant({
      body: { name: 'New Co', contactEmail: 'a@b.com' },
      user: { id: 'super-1' },
    } as any, res, next);

    expect(mockCreateTenant).toHaveBeenCalledWith('New Co', 'a@b.com', undefined);
    expect(mockUpdateSettings).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it('skips empty-string seller fields on create', async () => {
    const mockCreateTenant = authService.createTenant as jest.Mock;
    mockCreateTenant.mockResolvedValue({ id: 'new-tenant', name: 'New Co', contactEmail: 'a@b.com', contactPhone: null, isActive: true });
    const res = resMock();
    const next = jest.fn();

    await createTenant({
      body: {
        name: 'New Co',
        contactEmail: 'a@b.com',
        sellerLegalName: '',
        sellerVatNumber: '',
        fatooraApiUrl: '',
        fatooraClientId: '',
        fatooraClientSecret: '',
      },
      user: { id: 'super-1' },
    } as any, res, next);

    expect(mockUpdateSettings).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });
});
