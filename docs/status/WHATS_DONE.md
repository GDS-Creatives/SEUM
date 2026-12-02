# SEUM — What's Done

**Status:** Phase 2 retest fixes complete  
**Last updated:** 2 December 2026

## Completed fixes (client retest 30 Nov)

| # | Issue | Fix | Status |
|---|-------|-----|--------|
| #1 | Assign button opens trip page | `e.stopPropagation()` on assign click | ✅ Done |
| #2 | Pop-up dialogs unstyled | CSS modules added to dialogs | ✅ Done |
| #3 | API 404 errors | `/operations/` prefix added to endpoints | ✅ Done |
| #4 | Bulk assign wrong driver ID | Fixed to use `/operations/drivers/availability` | ✅ Done |
| #5 | Maintenance/retired buses assignable | Server rejects them | ✅ Done |
| #8 | Trip completes while legs open | `completeTrip()` requires all legs done | ✅ Done |
| #9 | Required vehicles from pax | Auto-calculated `vehicles_required` | ✅ Done |
| #10 | Edit Trip mixes old+new legs | Regenerate Legs button added to TripForm | ✅ Done |
| #11 | Old trips keep wrong legs | `migrate-fix-legs.ts` migration **RUN on live DB** — 6 trips fixed, legs regenerated with correct `src=auto`/`srcId` | ✅ Done |
| #12 | Past legs stay Scheduled | `isLegOverdue()` check added | ✅ Done |
| #14 | Bus list shows no status in dispatch | **UI implemented** - fetches `/operations/buses/availability`, shows status badges (Available/Busy/Maintenance/Out of service/Document expired) with colors | ✅ Done |
| #16 | Broken characters | Mojibake fixed in dict.trips.ts | ✅ Done |
| #17 | Progress ring rotated | CSS transform fixed on rings only | ✅ Done |
| #20 | Calendar cards missing trip serial | Trip serial display added | ✅ Done |
| N2 | Completed trips hide buttons | Buttons visible but read-only on completed | ✅ Done |
| N3 | Invoice button opens all trips | Invoice page filters by `trip_id` | ✅ Done |
| N1 | Finance section 500 | Migration `migrate-phase12.ts` ran on live server adding `deleted_at` column | ✅ Done |

## Phase 2.0 Foundation — Database & API Gates

| Item | Status |
|------|--------|
| Missing tables created (`locations`, `rate_cards`, `seasons`, `payments`, `credit_notes`, `driver_allowances`, `allowance_rules`, `location_travel_times`, `settings`) | ✅ Done |
| Missing columns added to `trips` (`program_status`, `ops_status`, `closing_status`, `vehicles_required`, `closed_at`, `closed_by`) | ✅ Done |
| Missing columns added to `trip_legs` (`leg_type`, `origin_location_id`, `destination_location_id`, `pickup_at`, `pax_planned`, `pax_actual`, `delay_reason`, `flight_number`, `flight_airline`, `landing_time`, etc.) | ✅ Done |
| Missing columns added to `trip_leg_assignments` (`seats`, `assigned_by`, `assigned_at`, `notified_at`) | ✅ Done |
| Missing columns added to `invoice_line_items` (`leg_id`, `vat_rate`, `vat_amount`) | ✅ Done |
| Missing columns added to `invoices` (`agent_id`) | ✅ Done |
| Missing columns added to `expenses` (`leg_id`) | ✅ Done |
| Default settings seeded (buffers, seat table, limits, VAT, currency) | ✅ Done |
| Default seasons seeded (Normal, Ramadan, Last 10 Nights, Hajj - 2027 Hijri dates) | ✅ Done |
| Backfill: `vehicles_required` from `vehicle_count` | ✅ Done |
| Backfill: `leg_type` from `route_type` | ✅ Done |
| Backfill: `pickup_at` from `leg_date` + `departure_time` | ✅ Done |
| `leg_type` check constraint updated to include `transfer` | ✅ Done |

## Verified gates

- Backend `tsc --noEmit`: clean (except pre-existing `config.ts` dotenv issue)
- Backend Jest: 692/700 passing (8 pre-existing failures from hardcoded 2026-12-01 date)
- Web `tsc --noEmit`: clean
- Web Vitest: 161/161 passing
- `next build`: clean
- Migration `migrate-fix-legs.ts`: compiles without syntax errors
- Graphify: 2294 nodes, 3302 edges, 380 communities

## Key files changed (this session)

- `backend/src/migrate-fix-legs.ts` — migration to regenerate legs for old trips (#11)
- `backend/migrations/004_phase2_foundation.ts` — Phase 2.0 foundation migration
- `backend/src/run-phase2-*.ts` — scripts to create tables, seed data, backfill
- `backend/src/services/tripLegService.ts` — dispatch and assignment logic (#5, #12)
- `apps/web/app/dashboard/trips/_components/TripForm.tsx` — Regenerate Legs button (#10)
- `apps/web/app/dashboard/trips/[id]/page.tsx` — N2 fix (completed trip buttons)
- `apps/web/app/dashboard/accounting/invoices/page.tsx` — N3 fix (invoice filtering)
- `apps/web/app/dashboard/trips/dispatch/page.tsx` — #12, #14 fixes (overdue legs, bus status display)
- `apps/web/app/dashboard/trips/calendar/page.tsx` — #20 fix (trip serial)
- `apps/web/lib/i18n/dict.trips.ts` — #14, #16 fix (busyWith, mojibake)
- `apps/web/components/ProgressRing.tsx` — #17 fix (ring rotation)
