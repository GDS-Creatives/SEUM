# Phase 2 — Scope, Delivery, and Defect Plan

**Updated:** 11 December 2026  
**Lifecycle baseline:** `docs/prd/SEUM_DEV_LIFECYCLE.md`  
**Client sources:** all PDFs in `phase2pdfs/`, including the 10 Dec Reply to Deployment Note  
**Authoritative scope:** the client’s signed agreement and approved PRD. Internal lifecycle labels (Phase 4/15/16) do **not** amend the agreement.

---

## 1. Scope position (corrected)

The client explicitly rejected the previous “out-of-scope / change-request” classification. That framing is withdrawn. The signed agreement and approved PRD are authoritative.

**Rule applied:** every item in the 10 Dec report is treated as within the agreed deliverables unless a specific agreement clause or PRD section proves otherwise. No item is reclassified as out of scope without an exact citation of:
- the exact functionality claimed out of scope,
- the agreement clause / PRD section that excludes it, and
- the precise excess over the documented requirement.

**Signed agreement text:** not present in this repository. Clause citations cannot be verified until the client provides the signed agreement and Annexure A. Where no clause is available, items remain in scope.

---

## 2. Agreed deliverables (from the agreement/PRD)

| Deliverable | Contents | Status |
|---|---|---|
| **Phase 1** | Fleet management, trip operations, basic accounting | Substantially complete (fleet readiness, bus availability, trip lifecycle, SAR 0 invoice repair, journal backfill) |
| **Month 2** | Scheduling, dispatch, assignment, driver profiles, licence tracking, documentation | Substantially complete (dispatch pagination, assignment, suggested vehicles, driver mobile page); licence tracking validation pending |
| **Month 5** | Accounting, invoicing, payroll, preventive maintenance, workshop, spare parts | Substantially complete (VAT per line, invoice sync, payment posting, journals); rate cards/seasons admin UI not yet built |
| **Phase 2 (expanded)** | Maintenance + WhatsApp | Maintenance breakdown backend complete; WhatsApp/SMS/email deferred by client on 5 Dec |
| **Phase 3** | Hajj/Umrah | Not yet in scope for this release |

**Dependencies brought forward** (e.g., ZATCA/Fatoora, accounting journals, drive-time matrix) remain in scope; only scheduling impact is negotiable, not inclusion.

---

## 3. 10 Dec report items — status matrix

The 10 Dec Reply to Deployment Note (SEUM-Reply-to-Deployment-Note-10-Dec-2026.pdf) was extracted to `%TEMP%\opencode\reply10.txt`. Each item below is mapped to an agreed deliverable and classified Done / Partial / Not done. Evidence is actual test results.

### 3.1 Section 1 — Company inputs requested by the client

| # | Item | Agreed deliverable | Classification | Evidence |
|---|---|---|---|---|
| 1 | Seller legal name, VAT number, registered address, invoice logo | Phase 16 company settings (in agreement scope) | **Done** | `tenant-seller-details.test.ts` 3/3; backend `tsc` PASS; web build PASS |
| 2 | Fatoora API URL, client ID, client secret | Phase 15 ZATCA/Fatoora (in agreement scope) | **Done (code level)** | `zatca.test.ts` 9/9; sandbox only; live clearance requires client OTP/credentials |
| 3 | Rate-card prices and season dates | Month 5 accounting/invoicing | **Not done** | APIs exist; admin UI not built; client will enter values through screens |
| 4 | Hotel-to-airport drive times | Month 2 scheduling/dispatch | **Done** | `travel-times.test.ts` 11/11; `TravelTimesCard.test.tsx` 4/4 |
| 5 | Driver allowances | Month 2 driver profiles/licence tracking | **Not done** | Allowance rule engine complete; admin setup screen not built |
| 6 | Driving/rest rules (block vs allow with reason) | Month 2 driver profiles | **Done (settings)** | `driving-rest-policy` suite 30/30; override policy stored |
| 7 | Accounting account mappings (default chart of accounts) | Phase 1 basic accounting | **Done** | `accountService.ts` seeds 4000 Revenue / 4100 Trip Revenue |
| 8 | Complete test company with valid driver licences and vehicles | Client to provide | **Not done (client action)** | Client will add later; demo drivers currently have expired licences |

### 3.2 Section 2 — Fatoora (ZATCA Phase 2)

| # | Item | Agreed deliverable | Classification | Evidence |
|---|---|---|---|---|
| 9 | Confirm onboarding method (CSR → OTP → CSID → compliance → production CSID) | Phase 15 Fatoora | **Not done (live)** | Code/mocked only; simulation environment tested; production requires client OTP at agreed time |

### 3.3 Section 3 — Notes on the test plan

| # | Item | Agreed deliverable | Classification | Evidence |
|---|---|---|---|---|
| 10 | Dispatch: day/week/month views, hourly vehicle timeline | Month 2 scheduling/dispatch | **Done** | R3 day/week/month timeline: focused tests 10/10; web build PASS |
| 11 | Trips page lists trips (not legs), with search and filters | Phase 1 trip operations | **Done** | `TripsPage.test.tsx` 12/12; calls `/operations/trips`; trip-level rows |
| 12 | Changing both dates must not show stale results | Month 2 dispatch | **Done** | `dispatch/__tests__/page.test.tsx` race regression test added |
| 13 | Departure pickup = take-off − check-in − drive time | Month 2 scheduling | **Done** | `tripLegs.test.ts` 23/23; 4h international / 2h domestic + drive time |
| 14 | Same calculation on create, edit, Regenerate Legs | Month 2 scheduling | **Done** | Drive-time lookup integrated into Trip Form leg generation |
| 15 | Vehicle assignment: 45/46 pax test; consistent required count everywhere | Month 2 assignment | **Done** | `vehicle-requirements.test.ts` 10/10; trip/leg/dispatch/server consistent |
| 16 | Fixed-path routes (`/rate-cards/find` etc.) not caught by `:id` | Phase 1 trip ops | **Done** | `operations.ts`: `/rate-cards/find` ordered before `/rate-cards/:id` |
| 17 | Retired buses show “Retired” and disabled | Phase 1 fleet | **Done** | `bus-availability.test.ts` 8/8 |

### 3.4 Section 4 — Price and invoice

| # | Item | Agreed deliverable | Classification | Evidence |
|---|---|---|---|---|
| 18 | VAT-inclusive vs VAT-exclusive per company; configurable VAT rate per line; zero-rated/exempt with reason | Month 5 accounting/invoicing | **Done** | `invoices.test.ts` 31 passed; per-line `vat_rate` + `vat_reason`; `priceIncludesVat` back-out |
| 19 | Trip priced after creation (SAR 0 invoice corrected); issued invoice price change | Month 5 invoicing | **Done** | `trip-pricing.test.ts` 6/6; `refreshDraftInvoiceForTrip` updates drafts |
| 20 | Manual invoices: VAT as rate per line, not typed amount | Month 5 invoicing | **Done** | `lineItemSchema` requires `vat_rate` + `vat_reason` when 0%; server computes VAT |

### 3.5 Section 5 — Profitability

| # | Item | Agreed deliverable | Classification | Evidence |
|---|---|---|---|---|
| 21 | Expected profit from draft revenue and posted profit shown separately | Phase 1 basic accounting | **Done** | `trip-profitability.test.ts` 12/12; selling/estimated vs posted revenue split |
| 22 | Trip serial and agent columns on profitability | Phase 1 trip ops | **Done** | API returns agent name; UI shows trip serial/agent columns |

### 3.6 Section 6 — Receipt security and validation

| # | Item | Agreed deliverable | Classification | Evidence |
|---|---|---|---|---|
| 23 | All uploaded files under `/uploads/` require login + same-company (not just receipts) | Phase 1 / security | **Done** | `uploads-security.test.ts` 7/7; authenticate + tenant checks on all routes |
| 24 | Logged out → 401; other company → 403 | Security | **Done** | `error-handler.test.ts` + `uploads-security.test.ts` 14/14 combined |

### 3.7 Section 7 — ZATCA, accounting, Fatoora

| # | Item | Agreed deliverable | Classification | Evidence |
|---|---|---|---|---|
| 25 | Seller details and QR on PDF; QR and XML endpoints; journal on issue; payment and Cash/AR entry | Phase 15 ZATCA + Phase 1 accounting | **Done** | `zatca.test.ts` 9/9; `payment-posting.test.ts` 5/5; journals backfilled live |
| 26 | New invoices post automatically when issued | Phase 1 accounting | **Done** | `postPaymentById()` + `backfillInvoiceAndPaymentJournals()`; live: 4 invoice + 4 payment journals (Demo), 1 invoice (SEUM) |
| 27 | Fatoora onboarding (see Section 2) | Phase 15 | **Not done (live)** | Mocked only; production requires client credentials |

### 3.8 Section 4 — Additional items requested on 10 Dec

| # | Item | Agreed deliverable | Classification | Evidence |
|---|---|---|---|---|
| 28 | Edit a trip after dispatch: preserve assigned leg IDs/codes/bus-driver; cancelled legs stay cancelled; match by key not position | Phase 1 trip ops | **Done** | `trips.test.ts` 43/43; source-aware matching by ID/srcId/autoSig |
| 29 | Breakdown workflow: pick trip/leg from list, show affected legs, take bus out of dispatch, suggest replacement, open maintenance order | Phase 2 maintenance | **Not done** | Backend `breakdownService.ts` complete; web UI workflow page not yet built |
| 30 | Nationality: not copied from agent; no invalid values (e.g. “EGAPT”) | Month 2 driver profiles | **Partial** | `TripForm.tsx` validates nationality against `COUNTRIES` ISO list; invalid values rejected on submit |
| 31 | Error handling: invalid IDs return 404, not 500 with DB message | Security/QA | **Done** | `errorHandler.ts` maps `22P02` → 404; generic 500; `error-handler.test.ts` 7/7 |
| 32 | Company Settings: Western digits in English interface | All screens | **Done** | `localeOf("ar") = "ar-SA-u-nu-latn"`; `format.test.ts` verifies no Arabic-Indic digits |
| 33 | Drive-time table | Month 2 scheduling | **Done** | R4a/R4b complete; 11/11 backend, 4/4 UI tests |
| 34 | Rate cards and seasons | Month 5 | **Not done** | APIs exist; admin UI not built |
| 35 | Allowances setup | Month 2 | **Not done** | Rule engine complete; admin UI not built |
| 36 | Driver mobile page (username/password, own legs only) | Month 2 | **Done** | `/dashboard/schedules` 8/8 tests; driver sees own legs only |
| 37 | Day/week/month dispatch | Month 2 | **Done** | R3 complete; 10/10 focused tests |
| 38 | AI Dispatch estimate | Client to confirm phase/date | **Not done** | Client allowed Phase 2 or Phase 3; estimate still needed from our side |

---

## 4. Security and error defects — QA obligations, not change requests

Per the client’s position, security and error defects are QA obligations, not change requests. The following were treated as defects and fixed:

| Defect | Fix | Evidence |
|---|---|---|
| Uploaded files open without login (10 Dec item 17 / 4 Dec item 11) | All `/uploads` routes require `authenticate` + tenant ownership; no `express.static` on `/uploads` | `uploads-security.test.ts` 7/7 |
| Invalid IDs return 500 with DB message | `errorHandler.ts`: `22P02` → 404; generic 500 message | `error-handler.test.ts` 7/7 |
| Receipt upload fails silently (4 Dec item 15) | Size/type validation before save; clear errors; form stays open | `uploads-security.test.ts` 7/7; receipt validation tests |

---

## 5. Items still claimed out of scope (none currently)

No item in the 10 Dec report is claimed out of scope. Per the corrected position, every item maps to an agreed deliverable unless a specific agreement clause or PRD section proves otherwise.

**To claim any item out of scope, the following must be provided:**
1. Exact functionality claimed out of scope,
2. Agreement clause / PRD section that excludes it,
3. Precise excess over the documented requirement.

The signed agreement and Annexure A are not in this repository, so clause citations cannot be verified at this time.

---

## 6. Delivery dates — pending client confirmation

The client asked for a deployment date for `test.seumerp.com`, plus a fix date and retest date per open defect in the 10 Dec report. No deployment configuration or reference exists in this repository, and no deployment pipeline has been identified.

**Dates not yet confirmed:**
- Deployment date for `test.seumerp.com`: **pending client confirmation**
- Fix date per open defect: **pending client confirmation**
- Retest date per open defect: **pending client confirmation**

Per the 10 Dec reply: “Please tell us when it is live on test.seumerp.com and we will re-test in full, in your order plus the additions in section 4.”

**Action required:** client to confirm deployment date for `test.seumerp.com`, then fix and retest dates can be committed per defect.

---

## 7. Remaining implementation work

| Item | Agreed deliverable | Estimate |
|---|---|---|
| Breakdown-to-maintenance workflow (web UI) | Phase 2 maintenance | Not estimated |
| Rate card and season admin screens | Month 5 | Not estimated |
| Allowances/overnight setup admin | Month 2 | Not estimated |
| AI Dispatch | Client to confirm Phase 2 or Phase 3 | Estimate needed from our side |
| Fatoora live onboarding | Phase 15 | Requires client OTP/credentials |
| Nationality validation (server-side reject of invalid values) | Month 2 | Partial — client-side validation done |

---

## 8. Verification totals (11 Dec 2026)

| Gate | Result |
|---|---|
| Backend TypeScript | PASS |
| Web TypeScript | PASS |
| Web production build (`next build`) | PASS |
| Backend full Jest suite | 775/775 passed (74 suites) |
| Web full Vitest suite | 206/206 passed (30 files) |
| i18n check | 159 files / 4,242 calls; all EN + AR keys present |
| `error-handler.test.ts` + `uploads-security.test.ts` | 14/14 passed |
| `tenant-seller-details.test.ts` | 3/3 passed |
| `TripsPage.test.tsx` (trip-level list) | 12/12 passed |
| `format.test.ts` (Western digits) | Passing |

---

## 9. Documentation references

- `docs/status/PROGRESS.md` — detailed implementation/test log (updated 11 Dec)
- `docs/prd/SEUM_PHASE2_SPEC.md` — consolidated Phase 2 spec and acceptance criteria
- `docs/prd/SEUM_DEV_LIFECYCLE.md` — original lifecycle phases
- `%TEMP%\opencode\reply10.txt` — extracted text of the 10 Dec PDF (primary checklist)
- `phase2pdfs/SEUM-Reply-to-Deployment-Note-10-Dec-2026.pdf` — latest client PDF
