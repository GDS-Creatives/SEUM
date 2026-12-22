# 21 December client re-test — code fix plan

Source: `phase2pdfs/SEUM-Trips-Retest-21-Dec-2026.pdf` (5 pages).
Baseline: `main` at `60b56d4`.

## Verification convention

- **Code fixed** means implementation + targeted automated tests at current HEAD, then full backend/web regression, both `tsc --noEmit`, web i18n check and production build.
- **Live verified** is separate. No item is claimed live on `test.seumerp.com` until the build is deployed and checked there.

## Stepwise checklist

- [x] **1. B11 uploaded files public / missing file 500.** Root cause of the 500 fixed: `getUploadTenantId` selected `tenant_id` from `driver_documents`, which has no such column; it now joins `drivers` (`d.tenant_id`) so an unknown filename returns 404 instead of a SQL error. Missing optional schema columns are skipped rather than aborting the lookup. Frontend now resolves stored `/uploads/...` paths against the authenticated API origin via a shared `uploadUrl()` helper (expense receipts, fuel receipts, driver photos, HR contracts/documents) instead of the web origin. Live probes on 22 Dec: `api.seumerp.com/uploads/<file>` and a missing filename both return 401 anonymously; `test.seumerp.com/uploads/...` returns Next.js 404; `/uploads` is only mounted through `routes/uploads.ts` with `authenticate`. **Verified:** backend `uploads-security.test.ts` 12/12, web `upload-url.test.ts` 3/3, both `tsc --noEmit`; configured DB smoke resolved the reported receipt to its tenant and returned null for a missing filename. **Deployment/nginx check pending:** confirm the deployed API build includes the authenticated upload route and nginx/VPS does not alias `/uploads` to disk.
- [x] **2. B21 approved-override leg cannot start + hidden error.** `capacity_override_reason` is now included in the leg assignment payload and mapped to `capacityOverrideReason`; `updateLegStatus` maps raw SQL assignment rows before the workflow gate (also fixing partner `licenseExpiry` mapping). A leg with a non-blank approved override may start with fewer vehicles than required or seats below pax; every other gate still applies and the start audit records the shortage override. Dispatch now shows every status refusal next to the status buttons (server message, network fallback, per-leg alert) instead of silently ignoring it. **Verified:** backend `trip-leg-workflow.test.ts` 60/60 (override allows start, blank override still refused, raw SQL mapping), full backend 1009/1009 (88 suites); web dispatch page 6/6, both `tsc --noEmit`. **Live deployment check pending.**
- [x] **3. B22 partner vehicle cost not counted in trip finance.** Backend already returns the partner cost for TR-2026-0035 (verified against the configured DB: partner assignment `TEST 7777` / `TEST Partner Transport` at SAR 800, summary `partnerCosts: 800`, profit `5700`). The real defect was stale UI state: assigning, editing or removing a partner vehicle called only `fetchTrip()`, so the Finance box kept its pre-assignment `0.00` / "No partner vehicle costs" / `6,500` profit until a full reload. Partner assignment changes (and trip actions) now refresh both trip and financials; added a regression test where the Finance box starts empty and updates to the partner cost/profit after assigning. **Verified:** web trip detail page tests 19/19, web `tsc --noEmit`. **Live deployment check pending.**
- [ ] **4. B10 assignment takes ~12 s.** Pending.
- [ ] **5. B23 day plan proposes nothing on partial coverage.** Pending.
- [ ] **6. B24 New Invoice VAT default.** Pending.
- [ ] **7. Notes:** B17 hide "Plans" for company admin; B12 suggest-vehicles fills remaining slots/explains; D6 manifest save confirmation; D8 partner vehicle type list; B16 variable API latency. Pending.
- [ ] **8. Full regression + client-facing 21 Dec report + docs.**
