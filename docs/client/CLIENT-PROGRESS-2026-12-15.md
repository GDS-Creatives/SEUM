# SEUM ERP — 13 December Report: Change Summary

**Date:** 15 December 2026
**Source:** *SEUM ERP · Trips & Assignment · technical report · 13 Dec 2026*
**Status:** Code fixes complete and on GitHub `main` (`5977832`). Database migrations applied. Code build not yet deployed to `test.seumerp.com`.

---

## 1. Status at a glance

| Section | Status |
|---|---|
| A — Items the report marked fixed | All 8 confirmed in code and tests |
| B1–B6, B9 — Open defects | **Fixed** with regression tests |
| B7 — Trips page lists legs | **Partial** — one row per trip, search/filters/pagination done; date-range and agent filters missing |
| B8 — Breakdown form | **Partial** — trip dropdown, affected legs, out-of-dispatch and suggestions done; maintenance order and per-leg reassignment missing |
| C1–C5 — Change requests | **All fixed** with regression tests |
| D1, D10 — Driver flow, reports | **Partial** (see section 4) |
| D2, D3, D4 — Close/lock, payments, driving hours | **Implemented in code**; needs a run on the deployed build |
| D5, D6, D7, D8, D9 | **Not built** — separate scope |

## 2. What changed — B items

- **B1** — Changing the number of legs no longer fails (409); legs renumber in two phases and old leg codes are never reused.
- **B2** — A trip price change now refreshes every linked **draft** invoice, not only auto-generated ones; issued invoices stay locked and warn that a credit note is needed.
- **B3** — Trip page and profitability list now use one revenue basis: posted invoice if present, otherwise the selling price as expected revenue.
- **B4** — Saving pax / vehicle type / count updates every open leg (manual and auto), and the API falls back to the trip values.
- **B5** — Driver edit no longer returns 500; licence/medical expiry updates save, including for Super Admin.
- **B6** — Season is resolved from the leg date automatically; rate cards are honoured by agent → season → base, and the New/Edit Trip form has **Suggest from rate cards**.
- **B9** — Duplicate "Airport check-in" card removed; numbers/dates use Western digits in both English and Arabic.

## 3. What changed — C items

- **C1** — Seller and Fatoora/ZATCA details are Super Admin-only: visible read-only in Company Settings, server rejects company-admin edits, and all seller + Fatoora fields (API URL, client ID, write-only secret, environment) are editable on the Super Admin company create/edit screens.
- **C2** — Seasons are created/edited/deleted only by Super Admin (per company); Company Settings shows them read-only.
- **C3** — Travel times support a vehicle type (generic fallback, exact type wins). Missing routes are estimated from distance with per-type speeds, and pickups subtract this drive time. Driver-conflict checks use the assigned bus type.
- **C4** — Each invoice can follow the company VAT setting (default), include VAT, or add VAT. Changing it on a draft reprices in one locked transaction; issued invoices stay locked. The VAT basis is shown on the invoice screen, trip Finance table and PDF.
- **C5** — Completed legs create pending allowances from company rules; payroll pays those configured amounts (not a flat SAR 25/trip), locks the period/rows, tracks pending → included → paid, and uses the correct driver-user join.

## 4. D items — current position

- **Partial:** D1 driver mobile flow (statuses, actual pax, delay, expense — no receipt upload/group-leader checks); D10 operations reports (on-time %, delays, utilisation, CSV — no empty km, profit per agent/trip, Excel/PDF).
- **Implemented, needs a live run:** D2 close trip with checklist and lock; D3 invoice payments; D4 driving-hours/rest enforcement.
- **Not built:** D5 flight-delay link, D6 split group across vehicles, D7 AI dispatch, D8 partner vehicles, D9 agent portal.

## 5. Verification

| Gate | Result |
|---|---|
| Backend Jest | **843/843 passed** (78 suites) |
| Web Vitest | **233/233 passed** (35 files) |
| TypeScript (backend + web) | **PASS** |
| Web production build | **PASS** |
| Database migrations (15 Dec 2026) | **PASS**, re-run with 0 changes |

**Migrations applied to the configured Supabase database:**
- `migrate-phase14.ts`, `migrate-phase15.ts`, `migrate-phase17.ts` — schema columns/index/FK verified.
- `migrate-fix-draft-invoices.ts` — 4 draft invoices corrected, 0 failed.
- `migrate-fix-leg-vehicles.ts` — 4 trips / 11 legs backfilled, 0 failed.

## 6. Deployment

- **GitHub:** all code, tests and docs pushed to `main`.
- **Database:** migrations and data corrections already applied.
- **`test.seumerp.com`:** still running the previous build. The new build awaits your confirmed deployment date, after which the step-by-step verification guide applies.

**Detailed guides:** `docs/client/CLIENT-PROGRESS-2026-12-14.md` (full test steps) · `docs/status/PDF-REPORT-AUDIT-2026-12-15.md` (point-by-point audit) · `docs/status/MIGRATION-RUN-2026-12-15.md` (migration evidence).
