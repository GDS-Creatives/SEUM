import { query, queryOne } from '../db';
import { ConflictError, NotFoundError } from '../utils/errors';

export const ALLOWANCE_LEG_TYPES = ['arrival', 'departure', 'intercity', 'intracity', 'ziyarah'] as const;

export interface AllowanceRuleInput {
  legType?: string;
  fromCity?: string | null;
  toCity?: string | null;
  amount?: number;
  /** null = both; true = overnight only; false = non-overnight only. */
  overnight?: boolean | null;
  isActive?: boolean;
}

interface AllowanceRuleRow {
  id: string;
  tenant_id: string;
  leg_type: string;
  from_city: string | null;
  to_city: string | null;
  amount: string | number;
  overnight: boolean | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

function mapRule(row: AllowanceRuleRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    legType: row.leg_type,
    fromCity: row.from_city,
    toCity: row.to_city,
    amount: Number(row.amount),
    overnight: row.overnight,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function cleanCity(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

async function assertNoDuplicate(
  tenantId: string,
  rule: Required<Pick<AllowanceRuleInput, 'legType' | 'amount'>> & AllowanceRuleInput,
  excludeId?: string
) {
  const params: any[] = [tenantId, rule.legType, cleanCity(rule.fromCity), cleanCity(rule.toCity), rule.overnight ?? null];
  let sql = `SELECT id FROM allowance_rules
    WHERE tenant_id = $1 AND leg_type = $2
      AND from_city IS NOT DISTINCT FROM $3
      AND to_city IS NOT DISTINCT FROM $4
      AND overnight IS NOT DISTINCT FROM $5`;
  if (excludeId) {
    sql += ' AND id <> $6';
    params.push(excludeId);
  }
  const existing = await queryOne<{ id: string }>(sql, params);
  if (existing) throw new ConflictError('An allowance rule with the same leg, route and overnight scope already exists');
}

export async function createAllowanceRule(tenantId: string, input: AllowanceRuleInput) {
  const rule = {
    legType: input.legType!,
    fromCity: cleanCity(input.fromCity),
    toCity: cleanCity(input.toCity),
    amount: input.amount!,
    overnight: input.overnight ?? null,
    isActive: input.isActive ?? true,
  };
  await assertNoDuplicate(tenantId, rule);
  const row = await queryOne<AllowanceRuleRow>(
    `INSERT INTO allowance_rules (tenant_id, leg_type, from_city, to_city, amount, overnight, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [tenantId, rule.legType, rule.fromCity, rule.toCity, rule.amount, rule.overnight, rule.isActive]
  );
  return mapRule(row!);
}

export async function listAllowanceRules(
  tenantId: string,
  params: { legType?: string; isActive?: boolean; page: number; pageSize: number }
) {
  const conditions = ['tenant_id = $1'];
  const values: any[] = [tenantId];
  let idx = 2;
  if (params.legType) { conditions.push(`leg_type = $${idx++}`); values.push(params.legType); }
  if (params.isActive !== undefined) { conditions.push(`is_active = $${idx++}`); values.push(params.isActive); }
  const where = conditions.join(' AND ');

  const count = await queryOne<{ count: string }>(`SELECT COUNT(*) FROM allowance_rules WHERE ${where}`, values);
  const rows = await query<AllowanceRuleRow>(
    `SELECT * FROM allowance_rules WHERE ${where}
     ORDER BY leg_type, from_city NULLS FIRST, to_city NULLS FIRST, overnight NULLS FIRST, created_at DESC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, params.pageSize, (params.page - 1) * params.pageSize]
  );
  return {
    data: rows.map(mapRule),
    meta: { total: Number(count?.count ?? 0), page: params.page, pageSize: params.pageSize },
  };
}

export async function getAllowanceRule(tenantId: string, id: string) {
  const row = await queryOne<AllowanceRuleRow>(
    'SELECT * FROM allowance_rules WHERE id = $1 AND tenant_id = $2', [id, tenantId]
  );
  if (!row) throw new NotFoundError('Allowance rule not found');
  return mapRule(row);
}

export async function updateAllowanceRule(tenantId: string, id: string, input: AllowanceRuleInput) {
  const current = await queryOne<AllowanceRuleRow>(
    'SELECT * FROM allowance_rules WHERE id = $1 AND tenant_id = $2', [id, tenantId]
  );
  if (!current) throw new NotFoundError('Allowance rule not found');

  const next = {
    legType: input.legType ?? current.leg_type,
    fromCity: input.fromCity !== undefined ? cleanCity(input.fromCity) : current.from_city,
    toCity: input.toCity !== undefined ? cleanCity(input.toCity) : current.to_city,
    amount: input.amount ?? Number(current.amount),
    overnight: input.overnight !== undefined ? input.overnight : current.overnight,
    isActive: input.isActive ?? current.is_active,
  };
  await assertNoDuplicate(tenantId, next, id);

  const row = await queryOne<AllowanceRuleRow>(
    `UPDATE allowance_rules SET
       leg_type = $1, from_city = $2, to_city = $3, amount = $4,
       overnight = $5, is_active = $6, updated_at = NOW()
     WHERE id = $7 AND tenant_id = $8 RETURNING *`,
    [next.legType, next.fromCity, next.toCity, next.amount, next.overnight, next.isActive, id, tenantId]
  );
  return mapRule(row!);
}

export async function deleteAllowanceRule(tenantId: string, id: string) {
  const current = await queryOne<{ id: string }>(
    'SELECT id FROM allowance_rules WHERE id = $1 AND tenant_id = $2', [id, tenantId]
  );
  if (!current) throw new NotFoundError('Allowance rule not found');
  // Historical allowances use ON DELETE SET NULL for rule_id.
  await query('DELETE FROM allowance_rules WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
  return { id };
}
