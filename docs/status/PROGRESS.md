# SEUM Phase 2 — Detailed Progress Log

**Structured UTF-8 log started:** 7 December 2026
**Purpose:** Record implementation steps and the actual tests/use cases run after each phase.
**Legacy log backup:** `C:\Users\jaisi\AppData\Local\Temp\opencode\SEUM-PROGRESS-legacy-backup.md`

---

## Phase A — Security and data integrity ✅

### A1. Protect uploaded files
**Implemented**
- Removed public static `/uploads` access.
- Added authenticated, tenant-checked download endpoint.
- Added safe-filename checks and 401/403/404 behaviour.

**Verification**
- `uploads-security.test.ts`: **7/7 passed**.
- Covered anonymous blocked, cross-tenant blocked, same-tenant allowed, unknown file, missing physical file, and traversal attempts.

### A2. Preserve leg IDs, assignments, and history
**Implemented**
- Replaced delete-and-recreate updates with source-aware matching by ID, `srcId`, `autoSig`, and route/date content.
- Only genuinely new legs receive new IDs.
- Assigned or started legs cannot be silently deleted.

**Verification**
- `trips.test.ts`: **43/43 passed**.
- Covered unchanged IDs, new-leg insertion, and refusal to delete history-bearing legs.

### A3. Derive trip status from legs
**Implemented**
- `recalcTripOpsStatus` now updates both `ops_status` and displayed `status`.
- No started legs → Scheduled/Confirmed; started legs → In progress; all done → Completed.
- Manual cancellation remains preserved.

**Verification**
- `trip-leg-workflow.test.ts`: **54/54 passed**.
- Live TR-2026-0033 now has `status=scheduled`, `ops_status=confirmed`, 5/5 legs scheduled, 0 started, and no stale timeline entries.

### Phase A full verification
- Backend TypeScript: **PASS**.
- Targeted Phase A suites: **91/91 passed**.
- Full backend suite: **701 passed, 8 failed (709 total)**.
- All 8 failures are the known pre-existing hardcoded `2026-12-01` fixtures; **no new Phase A regressions**.

---

## Phase B — Core trip, dispatch, and profitability defects

### B1. Upcoming dispatch legs with pagination ✅
**Implemented**
- Default dispatch query now uses `leg_date >= today` with no upper bound.
- Explicit date ranges and Today/Today +2 shortcuts remain supported.
- Initial web range is today with an empty end date.

**Verification**
- Backend `dispatch-legs.test.ts`: **9/9 passed**.
- Web `dispatch/__tests__/page.test.tsx`: **3/3 passed**.
- Backend and web TypeScript: **PASS**.

### B2. Correct departure buffers and drive-time support ✅
**Implemented**
- International vs domestic is determined from the flight route, not just the departure airport.
- 4 h international / 2 h domestic.
- Added optional `departureTravelMin` support for configured hotel-to-airport drive time.
- Existing departure times were corrected without changing leg IDs.

**Verification**
- `tripLegs.test.ts`: **23/23 passed**.
- JED → Mumbai at 18:37 → pickup 14:37.
- MED → New Delhi at 20:30 → pickup 16:30.
- MED → Jakarta at 22:00 → pickup 18:00.
- MED → Jakarta at 21:00 (TR-2026-0034) → pickup 17:00.
- MED → JED at 20:40 (domestic) → pickup 18:40.

### B3. Required vehicles from pax and usable seats ✅
**Implemented**
- Added `requiredVehiclesForPax()` with per-type capacity handling and unknown-type safeguards.
- New and edited legs now receive `pax_planned`, `vehicle_type`, and computed `required_vehicle_count`.
- Bus create/edit already required type and positive seats; legacy fleet data was backfilled.
- Live bus type mapping: Coaster/Hiace/Bus inferred only from explicit known models.

**Verification**
- `vehicle-requirements.test.ts`: **10/10 passed**.
- Covered 45/46 pax Bus, 30 Coaster, Hiace/Staria/GMC/Sedan, case-insensitive matching, and unknown types.
- Live bus data verified: all 8 client-visible buses now have a type and retain their actual seat counts.
- 10 trips/legs recalculated using each company’s settings.

### B4. Profitability calculation and columns ✅
**Implemented**
- Uses selling/estimated revenue when no posted invoice exists; posted invoice revenue takes precedence otherwise.
- Includes driver allowances through the real `driver_allowances.leg_id` relationship.
- Added agent name to API results and trip serial/agent columns to the UI.

**Verification**
- `trip-profitability.test.ts`: **12/12 passed**.
- Live TR-2026-0034 result: revenue **4,500**, costs **0**, profit **4,500**, margin **100%**, agent **adel alharbi**.

### B5. Distinct Retired bus status ✅
**Implemented**
- `retired` no longer maps to `in_maintenance`.
- API, dispatch types, and assign dialog now show **Retired**.
- Retired buses remain disabled.

**Verification**
- `bus-availability.test.ts`: **8/8 passed**.
- Includes the retired-vs-maintenance regression case.

### B6. Suggest vehicles action ✅
**Implemented**
- Added the missing `/operations/trips/suggest-vehicles` route.
- Reused the existing validator/controller/service.
- Suggestions now use actual fleet seats before falling back to configured type capacity.
- Added **Suggest vehicles** to the Assign dialog; it fills the first empty bus slot without overwriting an existing assignment.

**Verification**
- `suggest-vehicles.test.ts`: **3/3 passed**.
- Covered query-string validation, actual fleet seats, and conflict exclusion.
- Web TypeScript: **PASS**.

---

## Client answers received — 5 December 2026

- VAT-inclusive/exclusive and VAT rates are **per-company settings**.
- ZATCA Phase 1 **and Phase 2** are required in this phase.
- Drive times use a **manual per-company table**, not a maps provider.
- Dispatch requires **day/week/month views**, including a vehicle timeline.
- No external WhatsApp/SMS/email integrations for now.
- Drivers use username/password and see only their own legs.
- TR-2026-0033 assignments do **not** need restoration.
- AI Dispatch must be delivered; phase/date estimate is still ours to propose.

## Next implementation phase

### Phase C — Invoice, expense, and PDF work ✅

### C1. Create/update draft invoices on price change ✅
**Implemented**
- `refreshDraftInvoiceForTrip()` in `tripService.ts` — creates draft if missing, updates existing draft when `selling_price` changes
- `autoDraftInvoiceForTrip()` — refuses to create SAR 0 drafts when selling_price is empty/zero
- Backfilled `INV-2026-0020` (TR-2026-0034): SAR 4,500 + 675 VAT = SAR 5,175

**Verification**
- `trip-pricing.test.ts`: **6/6 passed**
- Web `trips.test.ts`: **41/41 passed** (updated tests for SAR 0 prevention)
- Live DB: `INV-2026-0020` updated to SAR 4,500 subtotal, SAR 675 VAT, SAR 5,175 total

### C2. Automatic VAT calculation ✅
**Implemented**
- `createInvoice()` calculates VAT automatically from company settings (`vatRate`, `priceIncludesVat`)
- `updateInvoice()` recalculates VAT when line items change
- `tripProfitabilityService` uses `selling_price` as revenue when no issued invoice exists

**Verification**
- `trip-profitability.test.ts`: **12/12 passed**
- `invoices.test.ts`: **23/23 passed** (updated for automatic VAT)
- Live TR-2026-0034: revenue **4,500**, profit **4,500**, margin **100%**

### C3. Receipt size/type validation ✅
**Implemented**
- `uploadReceipt` in `expenseController.ts` — max 5MB, image/PDF only
- Frontend: error display in expense form when upload fails

**Verification**
- `uploads-security.test.ts`: **7/7 passed** (upload security)
- Web TypeScript: **PASS**
- Web Vitest: **167/167 passed**

### C4. ZATCA QR/PDF and Fatoora integration — CODE COMPLETE ✅
**Implemented**
- Real ZATCA TLV QR payload generation and PNG data URLs.
- Seller legal name, VAT number, address, and logo settings per company.
- Seller details and QR image embedded on invoice PDFs.
- UBL-style XML generation with seller/customer/tax/total values and XML escaping.
- `qr_code` and `xml_payload` persisted with generation statuses.
- Configurable Fatoora API credentials and sandbox/production environment.
- Clearance submission with base64 XML, SHA-256 `invoiceHash`, Basic Auth, and returned/failed status persistence.
- API endpoints: `GET /accounting/invoices/:id/qr`, `GET /accounting/invoices/:id/xml`, `POST /accounting/invoices/:id/clearance`.
- Missing seller/Fatoora configuration returns explicit setup errors; no fake seller data.

**Verification**
- `zatca.test.ts`: **9/9 passed**.
- Covered TLV fields/order, PNG data URL, missing seller config, XML generation/escaping, clearance success, missing Fatoora config, and failed clearance.
- Existing `invoices.test.ts`: **23/23 passed**.
- Backend TypeScript: **PASS**.
- Full backend suite: **722 passed, 8 failed (730 total)**; all 8 remain pre-existing hardcoded-date fixtures.

**Live integration note:** Production Fatoora clearance requires each company to configure its real API URL, client ID, and client secret. The implementation is tested with mocked HTTP responses; no live clearance has been claimed.

### C5. Invoice/payment journal posting — CODE COMPLETE + LIVE BACKFILL ✅
**Implemented**
- Existing `postInvoiceIssued()` retained for revenue, VAT payable, and accounts receivable.
- Added `postPaymentReceived()` to record payment rows and post balanced Cash/AR journals.
- Added `postPaymentById()` for existing payment records and backfill usage.
- Payment references are reused on retry to prevent duplicate payments or journals.
- Added `backfillInvoiceAndPaymentJournals()` for issued/paid/overdue invoices.
- Payment API now records and posts payments automatically.

**Verification**
- `payment-posting.test.ts`: **5/5 passed**.
- Covered balanced Cash/AR posting, duplicate prevention, missing mappings, zero payments, and empty backfill.
- Backend TypeScript: **PASS**.
- Full backend suite: **727 passed, 8 failed (735 total)**; all 8 remain pre-existing hardcoded-date fixtures.

**Live backfill results**
- Demo Transport Co: **4 invoice journals + 4 payment journals**.
- SEUM Platform: **1 invoice journal**.
- Live DB verification: 4 posted `invoice` entries and 4 posted `invoice_payment` entries confirmed.

## Next major work
- R3: Dispatch day/week/month views with an hourly vehicle-availability timeline.
- R4: Complete per-company Trip Settings administration UI.
- R5: Driver mobile experience.
- R6: Execution/closing/reporting hardening.
- R7: AI Dispatch scope and delivery estimate.
- R8: Replace hardcoded-date fixtures and complete live browser verification.

## Client answers received — 5 December 2026

- VAT-inclusive/exclusive and VAT rates are **per-company settings**
- ZATCA Phase 1 **and Phase 2** are required in this phase
- Drive times use a **manual per-company table**, not a maps provider
- Dispatch requires **day/week/month views**, including a vehicle timeline
- No external WhatsApp/SMS/email integrations for now (deferred)
- Drivers use username/password and see only their own legs
- TR-2026-0033 assignments do **not** need restoration
- AI Dispatch must be delivered; phase/date estimate still needed

## Next implementation priority

Per client priority list ("Fix first: 11, then 1, 9, 10, 3, and 4"):
- ✅ #11 Security (uploaded files) — Phase A1 complete
- ✅ #1 Trips list showing only 2 rows — Phase B1 complete
- ✅ #9 VAT inconsistency — Phase C1/C2 complete
- ✅ #10 Invoice not created/updated on price change — Phase C1 complete
- ✅ #3 Required vehicles calculation — Phase B3 complete
- ✅ #4 Trip profitability showing profit 0 — Phase B4 complete

