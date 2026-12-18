import { query, queryOne } from '../db';
import { NotFoundError, ConflictError } from '../utils/errors';
import { findSeasonForDate } from './seasonService';
import { pricingLegType } from '@seum/shared';

interface RateCardRow {
  id: string;
  tenant_id: string;
  leg_type: string;
  from_city: string;
  to_city: string;
  vehicle_type: string;
  season_id: string | null;
  agent_id: string | null;
  price_per_vehicle: number;
  currency: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

function mapRateCard(row: RateCardRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    legType: row.leg_type,
    fromCity: row.from_city,
    toCity: row.to_city,
    vehicleType: row.vehicle_type,
    seasonId: row.season_id,
    agentId: row.agent_id,
    pricePerVehicle: Number(row.price_per_vehicle),
    currency: row.currency,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createRateCard(
  tenantId: string,
  input: {
    legType: string;
    fromCity: string;
    toCity: string;
    vehicleType: string;
    seasonId?: string | null;
    agentId?: string | null;
    pricePerVehicle: number;
    currency?: string;
    isActive?: boolean;
  }
) {
  const row = await queryOne<RateCardRow>(
    `INSERT INTO rate_cards (tenant_id, leg_type, from_city, to_city, vehicle_type, season_id, agent_id, price_per_vehicle, currency, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [
      tenantId,
      input.legType,
      input.fromCity,
      input.toCity,
      input.vehicleType,
      input.seasonId ?? null,
      input.agentId ?? null,
      input.pricePerVehicle,
      input.currency ?? 'SAR',
      input.isActive ?? true,
    ]
  );
  return mapRateCard(row!);
}

export async function listRateCards(
  tenantId: string,
  params: {
    legType?: string;
    fromCity?: string;
    toCity?: string;
    vehicleType?: string;
    seasonId?: string;
    agentId?: string;
    isActive?: boolean;
    page: number;
    pageSize: number;
  }
) {
  const conditions: string[] = ['tenant_id = $1'];
  const values: any[] = [tenantId];
  let idx = 2;

  if (params.legType) { conditions.push(`leg_type = $${idx++}`); values.push(params.legType); }
  if (params.fromCity) { conditions.push(`from_city ILIKE $${idx++}`); values.push(`%${params.fromCity}%`); }
  if (params.toCity) { conditions.push(`to_city ILIKE $${idx++}`); values.push(`%${params.toCity}%`); }
  if (params.vehicleType) { conditions.push(`vehicle_type ILIKE $${idx++}`); values.push(`%${params.vehicleType}%`); }
  if (params.seasonId) { conditions.push(`season_id = $${idx++}`); values.push(params.seasonId); }
  if (params.agentId) { conditions.push(`agent_id = $${idx++}`); values.push(params.agentId); }
  if (params.isActive !== undefined) { conditions.push(`is_active = $${idx++}`); values.push(params.isActive); }

  const where = conditions.join(' AND ');
  const offset = (params.page - 1) * params.pageSize;

  const countResult = await queryOne<{ count: string }>(
    `SELECT COUNT(*) FROM rate_cards WHERE ${where}`, values
  );
  const total = parseInt(countResult?.count || '0', 10);

  const rows = await query<RateCardRow>(
    `SELECT * FROM rate_cards WHERE ${where}
     ORDER BY created_at DESC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...values, params.pageSize, offset]
  );

  return {
    data: rows.map(mapRateCard),
    meta: { total, page: params.page, pageSize: params.pageSize },
  };
}

export async function getRateCard(tenantId: string, rateCardId: string) {
  const row = await queryOne<RateCardRow>(
    'SELECT * FROM rate_cards WHERE id = $1 AND tenant_id = $2',
    [rateCardId, tenantId]
  );
  if (!row) throw new NotFoundError('Rate card not found');
  return mapRateCard(row);
}

export async function updateRateCard(
  tenantId: string,
  rateCardId: string,
  input: {
    legType?: string;
    fromCity?: string;
    toCity?: string;
    vehicleType?: string;
    seasonId?: string | null;
    agentId?: string | null;
    pricePerVehicle?: number;
    currency?: string;
    isActive?: boolean;
  }
) {
  const existing = await queryOne<RateCardRow>(
    'SELECT id FROM rate_cards WHERE id = $1 AND tenant_id = $2',
    [rateCardId, tenantId]
  );
  if (!existing) throw new NotFoundError('Rate card not found');

  const fields: string[] = [];
  const values: any[] = [];
  let idx = 1;

  if (input.legType !== undefined) { fields.push(`leg_type = $${idx++}`); values.push(input.legType); }
  if (input.fromCity !== undefined) { fields.push(`from_city = $${idx++}`); values.push(input.fromCity); }
  if (input.toCity !== undefined) { fields.push(`to_city = $${idx++}`); values.push(input.toCity); }
  if (input.vehicleType !== undefined) { fields.push(`vehicle_type = $${idx++}`); values.push(input.vehicleType); }
  if (input.seasonId !== undefined) { fields.push(`season_id = $${idx++}`); values.push(input.seasonId); }
  if (input.agentId !== undefined) { fields.push(`agent_id = $${idx++}`); values.push(input.agentId); }
  if (input.pricePerVehicle !== undefined) { fields.push(`price_per_vehicle = $${idx++}`); values.push(input.pricePerVehicle); }
  if (input.currency !== undefined) { fields.push(`currency = $${idx++}`); values.push(input.currency); }
  if (input.isActive !== undefined) { fields.push(`is_active = $${idx++}`); values.push(input.isActive); }

  if (fields.length > 0) {
    fields.push('updated_at = NOW()');
    values.push(rateCardId, tenantId);
    await query(
      `UPDATE rate_cards SET ${fields.join(', ')} WHERE id = $${idx} AND tenant_id = $${idx + 1}`,
      values
    );
  }

  return getRateCard(tenantId, rateCardId);
}

export async function deleteRateCard(tenantId: string, rateCardId: string) {
  const existing = await queryOne<{ id: string }>(
    'SELECT id FROM rate_cards WHERE id = $1 AND tenant_id = $2',
    [rateCardId, tenantId]
  );
  if (!existing) throw new NotFoundError('Rate card not found');

  await query('DELETE FROM rate_cards WHERE id = $1 AND tenant_id = $2', [rateCardId, tenantId]);
  return { id: rateCardId };
}

/**
 * Find the matching rate card for a leg.
 * Priority: agent-specific rate card > season-specific rate card > general.
 * When no `seasonId` is supplied but a `date` is, the season is resolved from
 * that date first (leg date, then trip date) so Ramadan/holiday prices apply.
 * A "transfer" leg is priced as "intercity" when no transfer card exists.
 */
export async function findRateCard(
  tenantId: string,
  input: {
    legType: string;
    fromCity: string;
    toCity: string;
    vehicleType: string;
    seasonId?: string | null;
    agentId?: string | null;
    /** Leg or trip date (YYYY-MM-DD) used to resolve the season. */
    date?: string | null;
  }
) {
  const exact = await findRateCardOfType(tenantId, input);
  if (exact) return exact;
  const mapped = pricingLegType(input.legType);
  if (mapped !== String(input.legType || '').trim().toLowerCase()) {
    return findRateCardOfType(tenantId, { ...input, legType: mapped });
  }
  return null;
}

async function findRateCardOfType(
  tenantId: string,
  input: {
    legType: string;
    fromCity: string;
    toCity: string;
    vehicleType: string;
    seasonId?: string | null;
    agentId?: string | null;
    date?: string | null;
  }
) {
  let seasonId = input.seasonId ?? null;
  if (!seasonId && input.date) {
    const season = await findSeasonForDate(tenantId, input.date);
    seasonId = season?.id ?? null;
  }

  // 1. Agent-specific rate card
  if (input.agentId) {
    const agentCard = await queryOne<RateCardRow>(
      `SELECT * FROM rate_cards
       WHERE tenant_id = $1 AND leg_type = $2 AND from_city = $3 AND to_city = $4
         AND vehicle_type = $5 AND agent_id = $6 AND is_active = true
         AND (season_id IS NULL OR season_id = $7)
       ORDER BY season_id IS NULL ASC, created_at DESC LIMIT 1`,
      [tenantId, input.legType, input.fromCity, input.toCity, input.vehicleType, input.agentId, seasonId]
    );
    if (agentCard) return mapRateCard(agentCard);
  }

  // 2. Season-specific rate card (no agent override)
  if (seasonId) {
    const seasonCard = await queryOne<RateCardRow>(
      `SELECT * FROM rate_cards
       WHERE tenant_id = $1 AND leg_type = $2 AND from_city = $3 AND to_city = $4
         AND vehicle_type = $5 AND agent_id IS NULL AND season_id = $6 AND is_active = true
       ORDER BY created_at DESC LIMIT 1`,
      [tenantId, input.legType, input.fromCity, input.toCity, input.vehicleType, seasonId]
    );
    if (seasonCard) return mapRateCard(seasonCard);
  }

  // 3. General rate card (no agent, no season)
  const generalCard = await queryOne<RateCardRow>(
    `SELECT * FROM rate_cards
     WHERE tenant_id = $1 AND leg_type = $2 AND from_city = $3 AND to_city = $4
       AND vehicle_type = $5 AND agent_id IS NULL AND season_id IS NULL AND is_active = true
     ORDER BY created_at DESC LIMIT 1`,
    [tenantId, input.legType, input.fromCity, input.toCity, input.vehicleType]
  );
  if (generalCard) return mapRateCard(generalCard);

  return null;
}
