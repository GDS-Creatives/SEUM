> **ARCHIVED 19 Dec 2026 — superseded historical record, not current status.**
> Current docs: [docs/PROGRESS.md](../../PROGRESS.md) · [PDF-REPORT-AUDIT-2026-12-15.md](../PDF-REPORT-AUDIT-2026-12-15.md) · [FIX-PLAN-15-DEC-RETEST.md](../FIX-PLAN-15-DEC-RETEST.md) · [CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md](../CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md)

# SEUM — Independent Fix Plan (No Client Decisions Required)

**Date:** 5 December 2026  
**Source:** `SEUM-Trips-Remaining-Issues-04-Dec-2026.pdf`  
**Goal:** Complete every remaining change that can be implemented using the existing specification, current data, and the client's explicit retest observations.

## Delivery order

1. **Security and data integrity**
2. **Core trip/dispatch/profitability defects**
3. **Invoice, expense, and PDF infrastructure**
4. **Full verification and deployment**

---

## Phase A — Security and data integrity

### A1. Protect uploaded files (#11)
**Changes**
- Remove public static access to `/uploads/*`.
- Add authenticated download endpoint for receipts and documents.
- Authorize by logged-in user and matching `tenant_id`.
- Return 401 for anonymous users, 403 for another tenant, and 404 for missing files.
- Keep upload URLs working through the new protected endpoint.

**Tests**
- Anonymous request cannot download.
- Same-tenant user can download.
- Cross-tenant user receives 403.
- Existing receipt links continue to work after login.

### A2. Stop identity/history loss during leg regeneration (#6)
**Changes**
- Regenerate through `mergeAutoLegs` using `srcId` and `autoSig`.
- Preserve the existing leg ID when type, route, and source are unchanged.
- Preserve assignments, status, expenses, timestamps, and history.
- Create IDs only for genuinely new legs; remove only legs whose source was deleted.
- Apply the same merge logic to Edit Trip, Regenerate Legs, recurring trips, and imports.

**Tests**
- Unchanged assigned and unassigned legs keep their IDs.
- Changed route/date creates a replacement only where required.
- Regenerating twice is idempotent.

### A3. Derive trip status from legs (#13)
**Changes**
- Scheduled when no leg has started.
- In progress only when at least one leg is en route, at pickup, picked up, delayed, or completed.
- Completed only when every active leg is completed/cancelled.
- Recalculate status after every leg update and regeneration.
- Correct TR-2026-0033 to Scheduled and remove stale timeline entries that no longer match leg history.

**Tests**
- Scheduled trip cannot become In progress without a started leg.
- Completed trip requires all active legs completed/cancelled.
- TR-2026-0033 data verified after correction.

---

## Phase B — Core trip, dispatch, and profitability defects

### B1. Show upcoming dispatch legs with pagination (#1)
**Changes**
- Default to `leg_date >= today` instead of only today +2 days.
- Keep the existing today +2 shortcut as an optional filter.
- Retain trip/leg serial, agent, city, date, and status filters.
- Ensure pagination metadata reflects the complete result set.

**Tests**
- TR-2026-0034 appears without a custom filter.
- Multiple pages work correctly.
- Today +2 still works as a filter option.

### B2. Correct international/departure buffer logic (#2 — code portion)
**Changes**
- Determine international vs domestic from the **flight route**, not from whether the departure airport is Saudi.
- Example: JED → Mumbai is international even though JED is Saudi.
- Apply 4 h international / 2 h domestic.
- Add drive-time lookup through `location_travel_times` when configured; otherwise use the airport buffer and expose that drive time is not configured.
- Do not invent drive times.

**Tests**
- JED → Mumbai uses 4 h.
- MED → JED uses 2 h.
- Configured drive time is subtracted from pickup.
- Existing TR-2026-0032 departure is corrected using the international rule.

### B3. Calculate required vehicles from pax (#3)
**Changes**
- Backfill bus vehicle types and seat capacities where unambiguous.
- Require vehicle type when creating/editing buses.
- Use the configured seat table: `ceil(pax ÷ usable seats)`.
- Save the result to each leg and show assigned/required in dispatch.
- Show a clear “vehicle type required” warning for legacy buses missing data instead of silently assuming one bus.

**Tests**
- 45 pax in a 45-seat bus requires 1; 46 requires 2.
- 30 pax in a 22-seat Coaster requires 2.
- Missing bus type produces an actionable warning.

### B4. Fix profitability calculation and columns (#4)
**Changes**
- If there are no posted invoices, use the trip selling/estimated revenue shown in the table instead of defaulting posted revenue to zero.
- Include approved expenses and driver allowances in total costs.
- Calculate `profit = displayed revenue − expenses − allowances` and margin from that profit.
- Add trip number, agent, and assigned bus columns.
- Preserve the existing search filter.

**Tests**
- Revenue 4,500 with zero costs produces profit 4,500 and 100% margin.
- Posted invoices take precedence over estimated revenue.
- Trip number, agent, and bus values appear.

### B5. Return the real bus status (#5)
**Changes**
- Map `retired` to a distinct **Retired** status instead of `in_maintenance`.
- Keep retired buses disabled for assignment.
- Add EN/AR labels.

**Tests**
- MNO 1234 displays Retired and remains disabled.

### B6. Add the missing vehicle-suggestion action
**Changes**
- Add a “Suggest vehicles” action to the trip/assignment screen using the existing suggestion API and configured seat table.
- Display suggested vehicle type/count and capacity shortfall.
- Allow operations to accept the suggestion and update `vehicles_required`.

**Tests**
- Suggestion updates the required count and respects pax/capacity.

---

## Phase C — Invoice, expense, and PDF work

### C1. Create/update draft invoices on every price change (#10)
**Changes**
- Trigger invoice synchronization from both `updateTrip` and `setTripPrice`.
- Create a draft if none exists; update the existing draft otherwise.
- Never overwrite issued/paid/cancelled invoices.
- Keep line items, subtotal, VAT, total, and `updated_at` synchronized.
- Repair priced SAR 0 drafts, including INV-2026-0015 and INV-2026-0017.

**Tests**
- Price 4,500 → 4,600 updates the draft to 4,600 + 690 VAT = 5,290.
- Changing price creates a missing draft.
- Existing priced trips no longer have SAR 0 drafts.

### C2. Automatic VAT on manual invoices (#12 — standard 15% portion)
**Changes**
- Calculate 15% VAT automatically from line totals.
- Make the total VAT field read-only in the normal path.
- Store VAT rate and VAT amount per line.
- Keep a finance override only with an audit reason.
- Defer zero-rated/exempt business options until the client supplies the rules.

**Tests**
- SAR 1,000 produces VAT 150, not a typed arbitrary amount.
- Multiple lines calculate the correct total.

### C3. Receipt validation and visible upload errors (#15)
**Changes**
- Validate type and maximum 5 MB before creating the expense.
- Accept only image/PDF receipts.
- If upload fails, keep the form open and show the server error.
- Do not silently close after a failed receipt upload.
- Return 413 for oversized uploads rather than a generic 500.

**Tests**
- A 12 MB file is rejected before saving with “Max 5 MB”.
- Simulated upload failure keeps the modal open and displays the error.

### C4. Invoice PDF/ZATCA infrastructure (#14 — implementation portion)
**Changes**
- Add QR generation and seller/VAT fields to invoice PDF generation.
- Read seller details from company settings; never insert fake seller data.
- Render QR and seller tax details only when configured.
- Include subtotal, VAT, total, and whether the amount is VAT-inclusive/exclusive once that rule is confirmed.

**Tests**
- PDF contains a scannable QR when seller settings exist.
- Missing seller configuration produces a clear setup warning, not fabricated tax data.

### C5. Invoice/payment posting path (#16 — implementation portion)
**Changes**
- Wire issued invoices and payments into the existing accounting posting service.
- Require configured account mappings; do not invent account assignments.
- Return a clear setup error when mappings are absent.
- Add idempotency so retries cannot duplicate journals.
- Prepare a backfill routine for existing issued/paid invoices once mappings are available.

**Tests**
- No duplicate journals on retry.
- Issued invoice/payment posts only with valid mappings.
- Existing invoices are detectable for later backfill.

---

## Phase D — Verification and deployment

1. Run backend TypeScript and all backend tests.
2. Run web TypeScript, all web tests, i18n validation, and production build.
3. Add regression tests for every item above, not just happy paths.
4. Verify changed data directly in Supabase.
5. Deploy backend and web to `test.seumerp.com`.
6. Execute the client’s 4 December checklist in the browser, including anonymous receipt access and 12 MB receipt rejection.
7. Update `WHATS_DONE.md`, `WHATS_LEFT.md`, and the session report with actual live results.
8. Run `graphify update .` and remove temporary scripts.

## Explicitly excluded until client input arrives

- Restore deleted TR-2026-0033 assignments from backup.
- Add a real valid test driver.
- Final VAT-inclusive/exclusive selling-price rule and zero/exempt options.
- Actual hotel-to-airport drive times or maps provider selection.
- Seller legal name, VAT number, and ZATCA production onboarding.
- WhatsApp/SMS/email credentials and driver OTP provider.
- Final accounting account mappings and production posting/backfill.
- Confirmed seasonal dates, rate-card amounts, allowance amounts, and driving-limit policy.
- AI Dispatch scope decision.

## Definition of done for this plan

Every item in Phases A–C has code, tests, and a live verification result. Nothing is marked complete merely because it compiles. Items requiring client data remain visibly labelled **Waiting for client input**, not reported as developer bugs.
