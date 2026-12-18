# 15 December client re-test — code fix plan

Source: `phase2pdfs/SEUM-Trips-Retest-15-Dec-2026.pdf` (8 pages).
Code baseline: `main` at `6f82da0` (D7 and driver PWA included).

## Verification convention

- **Code fixed** means implementation + targeted automated tests at current HEAD, then full backend/web regression, both `tsc --noEmit`, web i18n check and production build.
- **Live verified** is separate. No item below is claimed live on `test.seumerp.com` until the build is deployed and checked there.
- Migrations must run on every real environment, not only locally.

## Stepwise checklist

- [x] **1. B10 + B20 assignment hang and trip status mismatch.** Moved `syncTripRollup`/`syncLegAssignmentStatus` after the assignment transaction commits (B10 lock wait fixed); leg roll-up now writes legacy `trips.status='en_route'` while retaining `ops_status='in_progress'`; phase 22 normalizes old rows. **Verified:** `assign-slots.test.ts` lock regression + `trip-leg-workflow.test.ts` status mapping (63/63), full backend 970/970, backend tsc; phase 22 run twice on configured DB (0 invalid statuses remaining). **Live assignment flow still needs deployed verification.**
- [x] **2. C4 + B11 invoice schema and upload security.** Added targeted idempotent `migrate-phase23.ts` (`npm run migrate:phase23`) for `invoice_line_items.vat_reason` and `invoices.price_includes_vat`; ran twice on the configured DB and both columns verified. New Invoice modal exposes the company VAT basis ("Add VAT on top of unit prices") and create/VAT-basis failures now display the server error near the action instead of failing silently. B11 re-verified: `/uploads` is mounted through authenticated `routes/uploads.ts`; ownership, missing-file 404 and traversal tests pass. **Verified:** invoices/uploads/settings-auth 45/45, new invoice page tests 2/2, full web 285/285 (43 files), both `tsc --noEmit`, i18n check (all 4697 literal calls have EN/AR keys). **Live DB still needs `npm run migrate:phase23` during deployment.**
- [x] **3. B14 + B5 medical fitness and expiry alerts.** `medicalFitnessStatus` mirrors licence expiry; expired medical fitness now blocks `assertDriverAssignable`, the leg start workflow (`DRIVER_MEDICAL_EXPIRED`) and the day dispatch plan, and is included in driver availability/calendar payloads. Assign and bulk-assign dialogs block expired-medical drivers, warn on expiring-soon licence/medical, and handle the `expiring_soon` status. Expiry-alert endpoints now include already-expired licences and medical fitness; the Drivers list shows expired/expiring licence and medical dates (red expired chips) and the profile shows expired banners. **Verified:** backend full 975/975 (86 suites), targeted assign-slots/workflow/dispatch-plan/drivers 89/89; web full 287/287 (44 files), both `tsc --noEmit`, i18n check (4705 calls), web production build. **Live deployment check pending.**
- [ ] **4. B12 + B6 vehicle/rate-card suggestions.** Reproduce and fix suggestion failures; accept the full leg-type vocabulary used by trips; resolve hotel names to cities; expose unpriced legs/errors on screen; tests.
- [ ] **5. B13 assignment dialog UX.** Total capacity across slots, always-visible override field when partial, errors near action, clear stale errors; tests.
- [ ] **6. B15 + B19 one VAT calculation/display basis.** Reconcile trip finance and invoice VAT display; use shared VAT helper for estimate, invoice and PDF; tests.
- [ ] **7. B18 + B8 breakdown workflow.** Normalize bus status writes (`maintenance` DB value, `in_maintenance` display only), show server errors, verify affected legs/reassignment; tests.
- [ ] **8. B2 price-change warning + refresh.** Re-check draft refresh on all price-edit paths; visible updated/credit-note warning; tests.
- [ ] **9. B17 small items.** Show leg-time changes before saving and do not silently move assigned legs; secrets already hidden (verify); hide inaccessible menu items; correct ZATCA guidance; correct breakdown labels; tests.
- [ ] **10. B16 slow reads.** Add/verify tenant/date/trip indexes, reduce duplicate queries where safe and notification-count polling; migration + tests where possible. Query latency itself remains a live check.
- [ ] **11. Full regression + docs.** Update `docs/PROGRESS.md`, `docs/status/PDF-REPORT-AUDIT-2026-12-15.md`, this checklist and memory sessions. Commit/push each coherent step without staging the user's client doc or `phase2pdfs/`.

## D1–D10 cross-check

At baseline all D1–D10 have code implementations; D7 and installable/offline driver PWA were completed on 17 Dec. They need deployed/live checks, not reimplementation.
