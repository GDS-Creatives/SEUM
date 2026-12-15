import { query, queryOne } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));

const mockQuery = query as jest.Mock;
const mockQueryOne = queryOne as jest.Mock;

const service = require('../services/companySettingsService');
const { companySettingsPatchSchema, tripSettingsPatchSchema } = require('../validators/settings');

const TID = 'tenant-1';
const UID = 'user-1';

beforeEach(() => jest.resetAllMocks());

describe('company settings defaults', () => {
  it('returns defaults when no row exists', async () => {
    mockQueryOne.mockResolvedValue(null);
    const settings = await service.getTripSettings(TID);
    expect(settings.exitBufferMin).toEqual({ JED: 90, MED: 60, default: 60 });
    expect(settings.checkInMin).toEqual({ international: 240, domestic: 120 });
    expect(settings.seatCapacity.Bus).toBe(45);
    expect(settings.legStartWindowMin).toBe(180);
    expect(settings.maxDrivingHoursPerDay).toBe(10);
    expect(settings.drivingRestOverridePolicy).toBe('allow_with_reason');
  });

  it('merges a stored partial object over the defaults', async () => {
    mockQueryOne.mockResolvedValue({ value: { exitBufferMin: { JED: 120 }, maxDrivingHoursPerDay: 9 } });
    const settings = await service.getTripSettings(TID);
    expect(settings.exitBufferMin.JED).toBe(120);
    expect(settings.exitBufferMin.MED).toBe(60);
    expect(settings.exitBufferMin.default).toBe(60);
    expect(settings.maxDrivingHoursPerDay).toBe(9);
    expect(settings.minRestHours).toBe(8);
  });

  it('does not mutate the shared defaults', async () => {
    mockQueryOne.mockResolvedValue(null);
    const first = await service.getTripSettings(TID);
    first.exitBufferMin.JED = 999;
    const second = await service.getTripSettings(TID);
    expect(second.exitBufferMin.JED).toBe(90);
  });
});

describe('updateCompanySettings', () => {
  it('merges the patch and upserts the full object', async () => {
    mockQueryOne.mockResolvedValue({
      value: { exitBufferMin: { JED: 90, MED: 60, default: 60 }, timezone: 'Asia/Riyadh' },
    });
    mockQuery.mockResolvedValue([]);

    const result = await service.updateCompanySettings(TID, { exitBufferMin: { JED: 100 } }, UID);

    expect(result.trip.exitBufferMin).toEqual({ JED: 100, MED: 60, default: 60 });
    expect(mockQuery).toHaveBeenCalledTimes(1);

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('ON CONFLICT (tenant_id, setting_key)');
    expect(params[0]).toBe(TID);
    expect(params[1]).toBe('trip');
    expect(params[3]).toBe(UID);
    expect(JSON.parse(params[2]).exitBufferMin.JED).toBe(100);
  });
});

describe('Fatoora secret merging', () => {
  it('keeps an existing secret for blank or redacted null patches', () => {
    const current = { ...service.DEFAULT_TRIP_SETTINGS, fatooraClientSecret: 'existing-secret' };
    expect(service.mergeTripSettings(current, { fatooraClientSecret: '' }).fatooraClientSecret).toBe('existing-secret');
    expect(service.mergeTripSettings(current, { fatooraClientSecret: null }).fatooraClientSecret).toBe('existing-secret');
  });

  it('sets or replaces a secret when a non-empty value is provided', () => {
    const current = { ...service.DEFAULT_TRIP_SETTINGS, fatooraClientSecret: 'existing-secret' };
    expect(service.mergeTripSettings(current, { fatooraClientSecret: 'replacement' }).fatooraClientSecret).toBe('replacement');
  });
});

describe('settings validation', () => {
  it('accepts a partial trip patch', () => {
    expect(tripSettingsPatchSchema.parse({ legStartWindowMin: 120 })).toEqual({ legStartWindowMin: 120 });
  });

  it('rejects a negative leg start window', () => {
    expect(() => tripSettingsPatchSchema.parse({ legStartWindowMin: -1 })).toThrow();
  });

  it('rejects driving hours above 24', () => {
    expect(() => tripSettingsPatchSchema.parse({ maxDrivingHoursPerDay: 25 })).toThrow();
  });

  it('rejects a zero seat capacity', () => {
    expect(() => tripSettingsPatchSchema.parse({ seatCapacity: { Bus: 0 } })).toThrow();
  });

  it('accepts block / allow_with_reason driving-rest policies only', () => {
    expect(tripSettingsPatchSchema.parse({ drivingRestOverridePolicy: 'block' })).toEqual({ drivingRestOverridePolicy: 'block' });
    expect(tripSettingsPatchSchema.parse({ drivingRestOverridePolicy: 'allow_with_reason' })).toEqual({ drivingRestOverridePolicy: 'allow_with_reason' });
    expect(() => tripSettingsPatchSchema.parse({ drivingRestOverridePolicy: 'always_allow' })).toThrow();
  });

  it('accepts all Fatoora fields and validates the environment', () => {
    const patch = {
      fatooraApiUrl: 'https://fatoora.example/api',
      fatooraClientId: 'client-1',
      fatooraClientSecret: 'secret',
      fatooraEnvironment: 'production',
    };
    expect(tripSettingsPatchSchema.parse(patch)).toEqual(patch);
    expect(tripSettingsPatchSchema.parse({ fatooraEnvironment: 'sandbox' })).toEqual({ fatooraEnvironment: 'sandbox' });
    expect(() => tripSettingsPatchSchema.parse({ fatooraEnvironment: 'staging' })).toThrow();
  });

  it('rejects unknown keys', () => {
    expect(() => tripSettingsPatchSchema.parse({ unknownRule: 1 })).toThrow();
  });

  it('accepts the { trip: ... } company wrapper and rejects unknown groups', () => {
    expect(companySettingsPatchSchema.parse({ trip: { minRestHours: 10 } })).toEqual({
      trip: { minRestHours: 10 },
    });
    expect(() => companySettingsPatchSchema.parse({ billing: {} })).toThrow();
  });
});

describe('setting resolvers', () => {
  const settings = {
    ...service.DEFAULT_TRIP_SETTINGS,
    exitBufferMin: { JED: 90, MED: 60, default: 45 },
    seatCapacity: { Bus: 45, Coaster: 22, Hiace: 11 },
  };

  it('resolves an exact airport code, case-insensitively', () => {
    expect(service.resolveExitBuffer(settings, 'jed')).toBe(90);
    expect(service.resolveExitBuffer(settings, 'MED')).toBe(60);
  });

  it('falls back to the default buffer for an unknown or missing code', () => {
    expect(service.resolveExitBuffer(settings, 'RUH')).toBe(45);
    expect(service.resolveExitBuffer(settings, null)).toBe(45);
  });

  it('resolves the check-in buffer', () => {
    expect(service.resolveCheckIn(settings, true)).toBe(240);
    expect(service.resolveCheckIn(settings, false)).toBe(120);
  });

  it('resolves seat capacity ignoring case and punctuation', () => {
    expect(service.resolveSeatCapacity(settings, 'Bus')).toBe(45);
    expect(service.resolveSeatCapacity(settings, 'coaster')).toBe(22);
    expect(service.resolveSeatCapacity(settings, 'HI-ACE')).toBe(11);
  });

  it('returns null for an unknown vehicle type', () => {
    expect(service.resolveSeatCapacity(settings, 'Spaceship')).toBeNull();
    expect(service.resolveSeatCapacity(settings, null)).toBeNull();
  });
});
