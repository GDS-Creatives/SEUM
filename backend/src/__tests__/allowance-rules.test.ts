import { query, queryOne } from '../db';

jest.mock('../db', () => ({ query: jest.fn(), queryOne: jest.fn() }));
const mockQ = query as jest.Mock;
const mockQ1 = queryOne as jest.Mock;
const TID = 'tenant-1';

const {
  createAllowanceRule,
  listAllowanceRules,
  updateAllowanceRule,
  deleteAllowanceRule,
} = require('../services/allowanceRuleService');

const ruleRow = (over: Record<string, any> = {}) => ({
  id: 'rule-1', tenant_id: TID, leg_type: 'intercity', from_city: 'Makkah', to_city: 'Madinah',
  amount: '120.00', overnight: true, is_active: true, created_at: '2026-12-11', updated_at: '2026-12-11',
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  mockQ.mockResolvedValue([]);
  mockQ1.mockResolvedValue(null);
});

describe('allowanceRuleService', () => {
  it('creates an overnight-specific rule', async () => {
    mockQ1.mockResolvedValueOnce(null); // duplicate
    mockQ1.mockResolvedValueOnce(ruleRow());

    const result = await createAllowanceRule(TID, {
      legType: 'intercity', fromCity: 'Makkah', toCity: 'Madinah', amount: 120, overnight: true,
    });

    expect(result).toMatchObject({ legType: 'intercity', amount: 120, overnight: true });
    expect(mockQ1.mock.calls[1][0]).toContain('overnight');
    expect(mockQ1.mock.calls[1][1]).toEqual([TID, 'intercity', 'Makkah', 'Madinah', 120, true, true]);
  });

  it('uses null for rules applying to both overnight scopes', async () => {
    mockQ1.mockResolvedValueOnce(null);
    mockQ1.mockResolvedValueOnce(ruleRow({ overnight: null }));

    const result = await createAllowanceRule(TID, { legType: 'arrival', amount: 50 });

    expect(result.overnight).toBeNull();
    expect(mockQ1.mock.calls[0][1]).toEqual([TID, 'arrival', null, null, null]);
  });

  it('rejects duplicate leg/route/overnight rules', async () => {
    mockQ1.mockResolvedValueOnce({ id: 'rule-existing' });

    await expect(createAllowanceRule(TID, { legType: 'arrival', amount: 50, overnight: false }))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  it('lists rules with pagination metadata', async () => {
    mockQ1.mockResolvedValueOnce({ count: '1' });
    mockQ.mockResolvedValueOnce([ruleRow()]);

    const result = await listAllowanceRules(TID, { page: 1, pageSize: 100 });

    expect(result.data).toHaveLength(1);
    expect(result.data[0].amount).toBe(120);
    expect(result.meta).toEqual({ total: 1, page: 1, pageSize: 100 });
  });

  it('updates a rule and excludes itself from duplicate checks', async () => {
    mockQ1.mockResolvedValueOnce(ruleRow()); // current
    mockQ1.mockResolvedValueOnce(null); // duplicate
    mockQ1.mockResolvedValueOnce(ruleRow({ amount: '135.00' })); // update returning

    const result = await updateAllowanceRule(TID, 'rule-1', { amount: 135 });

    expect(result.amount).toBe(135);
    expect(mockQ1.mock.calls[1][1]).toEqual([TID, 'intercity', 'Makkah', 'Madinah', true, 'rule-1']);
  });

  it('deletes a tenant-scoped rule', async () => {
    mockQ1.mockResolvedValueOnce({ id: 'rule-1' });

    const result = await deleteAllowanceRule(TID, 'rule-1');

    expect(result.id).toBe('rule-1');
    expect(mockQ).toHaveBeenCalledWith('DELETE FROM allowance_rules WHERE id = $1 AND tenant_id = $2', ['rule-1', TID]);
  });
});
