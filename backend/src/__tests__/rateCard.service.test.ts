import { query, queryOne } from '../db';

jest.mock('../db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';

const { createRateCard, listRateCards, getRateCard, updateRateCard, deleteRateCard, findRateCard } = require('../services/rateCardService');

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('rateCardService', () => {
  it('creates a rate card', async () => {
    mockQ1.mockResolvedValueOnce({ id: 'rc-1', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah', to_city: 'Makkah', vehicle_type: 'Bus', season_id: null, agent_id: null, price_per_vehicle: '450.00', currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' });

    const result = await createRateCard(TID, {
      legType: 'arrival',
      fromCity: 'Jeddah',
      toCity: 'Makkah',
      vehicleType: 'Bus',
      pricePerVehicle: 450,
    });

    expect(result.legType).toBe('arrival');
    expect(result.pricePerVehicle).toBe(450);
  });

  it('lists rate cards', async () => {
    mockQ1.mockResolvedValueOnce({ count: '1' });
    mockQ.mockResolvedValueOnce([{ id: 'rc-1', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah', to_city: 'Makkah', vehicle_type: 'Bus', season_id: null, agent_id: null, price_per_vehicle: '450.00', currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' }]);

    const result = await listRateCards(TID, { page: 1, pageSize: 10 });

    expect(result.data).toHaveLength(1);
    expect(result.meta.total).toBe(1);
  });

  it('gets a rate card by id', async () => {
    mockQ1.mockResolvedValueOnce({ id: 'rc-1', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah', to_city: 'Makkah', vehicle_type: 'Bus', season_id: null, agent_id: null, price_per_vehicle: '450.00', currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' });

    const result = await getRateCard(TID, 'rc-1');

    expect(result.id).toBe('rc-1');
    expect(result.pricePerVehicle).toBe(450);
  });

  it('updates a rate card', async () => {
    mockQ1.mockResolvedValueOnce({ id: 'rc-1' });
    mockQ1.mockResolvedValueOnce({ id: 'rc-1', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah', to_city: 'Makkah', vehicle_type: 'Bus', season_id: null, agent_id: null, price_per_vehicle: '500.00', currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-28' });

    const result = await updateRateCard(TID, 'rc-1', { pricePerVehicle: 500 });

    expect(result.pricePerVehicle).toBe(500);
  });

  it('deletes a rate card', async () => {
    mockQ1.mockResolvedValueOnce({ id: 'rc-1' });
    mockQ.mockResolvedValue(undefined);

    const result = await deleteRateCard(TID, 'rc-1');

    expect(result.id).toBe('rc-1');
  });

  it('finds a rate card - agent-specific first', async () => {
    mockQ1.mockResolvedValueOnce({ id: 'rc-agent', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah', to_city: 'Makkah', vehicle_type: 'Bus', season_id: null, agent_id: 'agent-1', price_per_vehicle: '500.00', currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' });

    const result = await findRateCard(TID, {
      legType: 'arrival',
      fromCity: 'Jeddah',
      toCity: 'Makkah',
      vehicleType: 'Bus',
      agentId: 'agent-1',
    });

    expect(result).not.toBeNull();
    expect(result!.agentId).toBe('agent-1');
    expect(result!.pricePerVehicle).toBe(500);
  });

  it('finds a rate card - season-specific fallback', async () => {
    // agent-specific: none
    mockQ1.mockResolvedValueOnce(null);
    // season-specific: found
    mockQ1.mockResolvedValueOnce({ id: 'rc-season', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah', to_city: 'Makkah', vehicle_type: 'Bus', season_id: 's-1', agent_id: null, price_per_vehicle: '400.00', currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' });

    const result = await findRateCard(TID, {
      legType: 'arrival',
      fromCity: 'Jeddah',
      toCity: 'Makkah',
      vehicleType: 'Bus',
      seasonId: 's-1',
    });

    expect(result).not.toBeNull();
    expect(result!.seasonId).toBe('s-1');
    expect(result!.pricePerVehicle).toBe(400);
  });

  it('resolves the season from a date before looking up the card (B6)', async () => {
    // 1. season lookup by date
    mockQ1.mockResolvedValueOnce({
      id: 's-ramadan', tenant_id: TID, name_en: 'Ramadan', name_ar: 'رمضان',
      start_date: '2027-02-15', end_date: '2027-03-15', priority: 10,
      is_active: true, created_at: '2026-12-01', updated_at: '2026-12-01',
    });
    // 2. season-specific rate card
    mockQ1.mockResolvedValueOnce({
      id: 'rc-ramadan', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah',
      to_city: 'Makkah', vehicle_type: 'Bus', season_id: 's-ramadan', agent_id: null,
      price_per_vehicle: '1200.00', currency: 'SAR', is_active: true,
      created_at: '2026-11-27', updated_at: '2026-11-27',
    });

    const result = await findRateCard(TID, {
      legType: 'arrival',
      fromCity: 'Jeddah',
      toCity: 'Makkah',
      vehicleType: 'Bus',
      date: '2027-02-20',
    });

    expect(result).not.toBeNull();
    expect(result!.seasonId).toBe('s-ramadan');
    expect(result!.pricePerVehicle).toBe(1200);
    expect(mockQ1.mock.calls[0][0]).toContain('FROM seasons');
    expect(mockQ1.mock.calls[1][1]).toContain('s-ramadan');
  });

  it('finds a rate card - general fallback', async () => {
    // No agentId, no seasonId - only general query is called
    mockQ1.mockResolvedValueOnce({ id: 'rc-general', tenant_id: TID, leg_type: 'arrival', from_city: 'Jeddah', to_city: 'Makkah', vehicle_type: 'Bus', season_id: null, agent_id: null, price_per_vehicle: '350.00', currency: 'SAR', is_active: true, created_at: '2026-11-27', updated_at: '2026-11-27' });

    const result = await findRateCard(TID, {
      legType: 'arrival',
      fromCity: 'Jeddah',
      toCity: 'Makkah',
      vehicleType: 'Bus',
    });

    expect(result).not.toBeNull();
    expect(result!.seasonId).toBeNull();
    expect(result!.agentId).toBeNull();
    expect(result!.pricePerVehicle).toBe(350);
  });

  it('returns null when no rate card matches', async () => {
    mockQ1.mockResolvedValueOnce(null);
    mockQ1.mockResolvedValueOnce(null);
    mockQ1.mockResolvedValueOnce(null);

    const result = await findRateCard(TID, {
      legType: 'arrival',
      fromCity: 'Unknown',
      toCity: 'Nowhere',
      vehicleType: 'Bus',
    });

    expect(result).toBeNull();
  });
});
