# Migration Run — 15 December 2026

**Scope:** the three schema migrations and two data corrections for the 13 Dec
technical report (C3, C4, C5, B2, B4).
**Target:** the configured Supabase Postgres database (`DATABASE_URL` in
`backend/.env`), database `postgres`. Credentials are not recorded here.
**Result:** **all five scripts passed, twice.** The second run made no changes,
which proves they are idempotent.

> Code deployment to `test.seumerp.com` is still pending. These database
> changes are backward-compatible with the currently deployed build: three
> nullable columns, one unique index and two data corrections.

---

## 1. Pre-run state

| Check | Value |
|---|---|
| `invoices.price_includes_vat` | absent |
| `location_travel_times.vehicle_type` | absent |
| `driver_allowances.payroll_batch_id` | absent |
| Travel-time rows | 0 |
| Driver allowances | 0 |
| Draft invoices linked to trips | 17 |
| Trips with stale leg vehicle/pax data | 4 |
| Invoices / trips / legs | 24 / 39 / 63 |

A snapshot of the affected draft invoices and trips was saved before the run.

## 2. Schema migrations — passed

| Script | Result |
|---|---|
| `migrate-phase14.ts` | `invoices.price_includes_vat` added — `boolean`, nullable |
| `migrate-phase15.ts` | `location_travel_times.vehicle_type` added — `varchar`, nullable; old pair-only unique constraint removed; unique index `idx_travel_times_pair_vehicle` created on `(tenant_id, from_location_id, to_location_id, COALESCE(vehicle_type, ''))` |
| `migrate-phase17.ts` | `driver_allowances.payroll_batch_id` added — `uuid`, nullable, FK `driver_allowances_payroll_batch_id_fkey` → `payroll_batches(id)` |

## 3. Data corrections — passed

### B2 — draft invoices synced with trip selling price

`migrate-fix-draft-invoices.ts`: **4 corrected, 13 already correct/skipped, 0 failed.**

| Invoice | Before | After |
|---|---|---|
| INV-2026-0003 (TR-2026-0002) | 0.00 + 0.00 = 0.00 | 4,500.00 + 675.00 = **5,175.00** |
| INV-2026-0015 | 0.00 + 0.00 = 0.00 | 2,500.00 + 375.00 = **2,875.00** |
| INV-2026-0017 | 0.00 + 0.00 = 0.00 | 2,500.00 + 375.00 = **2,875.00** |
| INV-2026-0021 | 6,000.00 + 900.00 = 6,900.00 | 6,500.00 + 975.00 = **7,475.00** |

The remaining 13 drafts were already consistent, or belong to a trip with no
selling price (e.g. INV-2026-0003 in the second tenant, whose TR-2026-0009 has
`selling_price = NULL`), so they were correctly left alone.

### B4 — required vehicles propagated to every open leg

`migrate-fix-leg-vehicles.ts`: **4 trips fixed, 35 already correct/skipped, 0 failed.**

| Trip | Pax / type | Target | Legs updated |
|---|---|---|---|
| TR-2026-0001 | 5 / Bus | 3 | 2 |
| TR-2026-0008 | 40 / Bus | 2 | 1 |
| TR-2026-0031 | 21 / Bus | 2 | 5 |
| TR-2026-0035 | 50 / Bus | 2 | 3 |

TR-2026-0035 now has `required_vehicle_count = 2`, `pax_planned = 50` and
`vehicle_type = Bus` on all three legs.

## 4. Post-run verification

| Check | Result |
|---|---|
| All three columns present with expected types/nullability | **PASS** |
| Unique index `idx_travel_times_pair_vehicle` present | **PASS** |
| Only the primary-key unique constraint remains on `location_travel_times` | **PASS** |
| Payroll-batch FK present | **PASS** |
| `invoices.price_includes_vat` | 24 rows, all `NULL` → every historical invoice follows its company setting |
| Open legs matching trip pax / type / required count | **34/34, 0 mismatched trips** |
| Second run of all five scripts | **0 corrected, 0 fixed, 0 failed** |
| Same-tenant duplicate invoice numbers | none (`UNIQUE (tenant_id, invoice_number)` intact) |

Cross-tenant invoice numbers repeat (three tenants use `INV-2026-0001…0003`);
that is allowed by the schema and is not a data error.

## 5. What remains

1. Deploy the `main` build (`b39c7f3`) to `test.seumerp.com` and restart the
   backend.
2. Re-run the five scripts only if the deployment target is a different
   database; they are idempotent.
3. Run the live verification steps in
   `docs/client/CLIENT-PROGRESS-2026-12-14.md`.
