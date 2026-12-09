# SEUM Trips & Assignment — Progress Update

**Date:** 8 December 2026  
**Prepared for:** SEUM Client Review  
**Scope:** Trips, dispatch, assignments, invoicing, expenses, and related security fixes

---

## 1. Overall status

All issues raised in the **3 December retest report** have been addressed in code or clarified by your decisions. The high-priority follow-up items from the **4 December report** have also been implemented.

The current work is now focused on the remaining Phase 2 functionality, led by **ZATCA invoice support**, accounting integration, and the additional dispatch/settings experiences confirmed in your answers.

> **Deployment note:** These changes have passed automated tests and direct database checks. The latest build has not yet been deployed to `test.seumerp.com`; we will confirm when it is ready for browser retesting.

---

## 2. Completed work

### Security and data integrity
- Uploaded receipts and documents now require authentication and company-level authorization.
- Leg regeneration preserves existing leg IDs, assignments, statuses, and history wherever the leg is unchanged.
- Trip status now follows actual leg progress, preventing incorrect “Completed” or “In progress” states.

### Dispatch and assignments
- Daily Dispatch now shows all upcoming legs with pagination, while preserving explicit date filters and shortcuts.
- Departure pickup now uses **4 hours for international flights and 2 hours for domestic flights**, with support for configured drive times.
- Required vehicles are calculated from passenger count and usable seats.
- Bus availability now includes the real status, including a distinct **Retired** label.
- Added **Suggest vehicles**, using actual fleet seats and availability.
- Retired/maintenance buses remain blocked from assignment.

### Trip page and finance
- Draft invoices are created or updated whenever a trip’s selling price is added or changed.
- Zero-value draft invoices caused by missing prices have been repaired.
- VAT is calculated automatically from company settings instead of being entered as an arbitrary amount.
- Trip Profitability now uses the selling/estimated revenue when there is no issued invoice and includes allowances, trip serial, and agent details.
- Receipt uploads now validate size and type and display clear errors without silently closing the form.

### Other fixes
- Corrected leg codes and numbering.
- Corrected arrival buffers and airport destinations.
- Corrected pax and vehicle data on existing legs.
- Fixed invoice `trip_id` filtering and profitability search.
- Fixed duplicate Print Manifest, encoding issues, allowance text, and calendar end times.

---

## 3. Verification completed

| Check | Result |
|------|--------|
| Backend automated tests | **713 passing** |
| Backend remaining test failures | 8 pre-existing date-specific fixtures; no new regressions |
| Web automated tests | **167/167 passing** |
| Backend TypeScript | Pass |
| Web TypeScript | Pass |
| Web production build | Pass |
| English/Arabic translation validation | **4,049 keys checked, all present** |
| Direct Supabase data checks | Completed for leg codes, buffers, pax data, invoice totals, and profitability |

---

## 4. Work currently in progress

### ZATCA invoice support
The placeholder invoice QR/XML implementation has now been replaced with working code:
- ZATCA-compatible QR payload generation and QR rendering on tax invoices
- Seller legal name, VAT number, address, and logo settings on invoice PDFs
- UBL-style invoice XML generation and storage
- Configurable Fatoora clearance submission with invoice hash, credentials, and status tracking
- API endpoints for QR, XML, and clearance submission

**Verification:** 9 ZATCA tests pass, plus the existing 23 invoice tests. Production clearance still requires each company’s real Fatoora API URL, client ID, and client secret to be configured. No live clearance is being claimed yet.

---

## 5. Remaining work

### Near-term
1. **Complete ZATCA support**
   - QR and seller details on PDFs
   - Phase 1 QR support and Phase 2 Fatoora integration/clearance as requested

2. **Accounting journal integration — completed in code and backfilled**
   - Revenue is posted when an invoice is issued.
   - Payments are recorded and posted when received.
   - Payment references and idempotency prevent duplicate journals.
   - Existing issued/paid invoices were backfilled: 4 invoice journals and 4 payment journals on the demo company, plus 1 invoice journal on the platform company.
   - Payment-posting tests: **5/5 passing**.

3. **Dispatch day/week/month views**
   - Day, week, and month selection
   - Hourly vehicle-availability timeline for days where a vehicle serves multiple legs

4. **Complete Trip Settings administration**
   - Drive-time table
   - Rate cards and seasons
   - Vehicle types and seat capacities
   - Driver allowances and driving/rest policies
   - Company/invoice details and chart-of-account mappings

### Following that
- Driver mobile experience with username/password and driver-only legs
- Remaining execution, expense approval, closing, and reporting hardening
- AI Dispatch, which you confirmed must be delivered
- Deployment and browser retesting on `test.seumerp.com`

---

## 6. Inputs already clarified by you

Thank you for the answers provided on 5 December. They confirmed:
- VAT-inclusive/exclusive behavior and VAT rates are **per-company settings**
- ZATCA Phase 1 **and Phase 2** are required in this phase
- Drive times use a **manual company-managed table**, not a maps provider
- Dispatch requires **day/week/month views**
- External WhatsApp/SMS/email integrations are deferred for now
- Drivers use username/password and see only their own legs
- TR-2026-0033 assignments do not need restoration
- AI Dispatch must be delivered

No further business-rule clarification is required from you at this stage.

---

## 7. Next update

The next progress update will cover:
- ZATCA invoice PDF/QR implementation status
- Accounting journal integration status
- Deployment of the latest build to `test.seumerp.com`
- The browser retest checklist and results

---

**Prepared by:** SEUM Development Team  
**Report date:** 8 December 2026
