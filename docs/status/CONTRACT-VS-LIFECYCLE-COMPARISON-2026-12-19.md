# SEUM ERP — Contract vs Development Lifecycle PRD: Comparison & Status

**Date:** 19 December 2026  
**Project:** SEUM ERP Platform  
**Code baseline:** `main` at `75f01b4` (latest pushed commit; code HEAD verified at `641d96b`)  
**Sources compared:**
- `SEUM_ERP_Developer_Terms.docx` — Software Development Agreement + Annexure A (“approved project scope”)
- `docs/prd/SEUM_DEV_LIFECYCLE.md` — SEUM ERP Full Software Development Lifecycle (internal PRD / delivery checklist)
- Supporting evidence: `docs/status/PROGRESS.md`, `docs/status/PDF-REPORT-AUDIT-2026-12-15.md`, `docs/status/FIX-PLAN-15-DEC-RETEST.md`, `docs/prd/CLIENT_UPDATE_PHASES_1-8.1.md`, code, and test suites

> This is an internal technical/status comparison, not legal advice. The contract copy in the repo appears unsigned (Developer signature/date blank; Client fields blank).

---

## 1. Executive summary

| Question | Answer |
|---|---|
| Is the core ERP built and tested? | **Yes — code level.** Phases 0–9 of the lifecycle PRD (platform, fleet, trips/dispatch, drivers/HR, finance, maintenance, bookings, notifications, GPS/realtime) are largely implemented and covered by automated tests. Latest regression: backend **1001/1001** (88 suites), web **306/306** (45 files), both `tsc`, i18n check (4725 calls), production build. |
| Is the full contract complete? | **No.** Contract Phase 3 (public booking website/customer portal + dedicated Hajj/Umrah module), Phase 4 (AI chatbot, OCR, predictive analytics), and much of Phase 5 (camera/MDVR/ADAS/DMS/BSD software, passenger displays, deployment/go-live) are not built. |
| Estimate of full contract scope at code level | **~40–55%** of total Annexure A scope (phase-weighted ~40–45%, monthly-milestone-weighted ~55%). Core operational engine is **~85–90%** complete at code level. |
| Live/UAT status | **0% accepted.** Current build is not deployed/verified on `test.seumerp.com`; UAT and contract’s 15-business-day acceptance period have not started. |
| Biggest document conflict | **Driver accept/reject trips.** Contract says drivers **cannot** accept/reject; lifecycle PRD §2.4 explicitly marks driver accept/reject as done, and the code/tests still implement it. |
| Other major scope conflicts | Hardware/camera/AI-safety boundary; AI chatbot/OCR/predictive analytics (contract Phase 4 vs lifecycle says chatbot is future); WhatsApp live sending (lifecycle marks done, code is stubbed); public booking website/portal (both require, neither built). |

---

## 2. The two source documents at a glance

| Aspect | Contract (`SEUM_ERP_Developer_Terms.docx`) | Lifecycle PRD (`docs/prd/SEUM_DEV_LIFECYCLE.md`) |
|---|---|---|
| Nature | Signed commercial agreement + Annexure A scope summary | Detailed internal software lifecycle / feature checklist |
| Structure | Clauses 1–18 + Annexure A: 5 phases + 6 monthly milestones | 18 phases (Phase 0–17) + cross-cutting concerns + development principles |
| Timeline | **6 months on working-days basis** (dated 20-06-2026); extensions allowed for client delays/approvals/credentials/feedback; change requests separately scoped | No calendar dates; phases ordered sequentially; many items marked complete with Aug/Sep 2026 dates |
| Total phase estimates | Phase 1: 40d, Phase 2: 30d, Phase 3: 30d, Phase 4: 30d, Phase 5: 50d = **180 working days** | Not effort-estimated; checklist has **697 checked ✅ items** (Phases 0–9, plus part of 8) and **315 unchecked items** (Phase 8.5, 10–17) |
| Hardware | Clause 5: third-party services/hardware/hosting/GPS APIs/cameras/APIs outside development scope; **but Annexure lists MDVR, camera monitoring, ADAS/DMS/BSD, passenger display phases** | Explicitly states at top: **“This document covers ONLY the software platform. Hardware (MDVR, ADAS, DMS, BSD, GPS devices, CCTV cameras, LED/LCD displays, etc.) is excluded.”** Defines software-side layers for GPS, AI events, monitoring/control room |
| AI scope | Phase 4: **AI Chatbot Integration, OCR Processing, Predictive Analytics** (30 days) | No OCR/predictive analytics phases; explicitly calls **chatbot future** (§7.8/Phase 14 note); has Phase 10 “AI Safety Event Integration (software side)” (ADAS/DMS events), unchecked |
| WhatsApp / messaging | Phase 2 includes **WhatsApp Integration**; Month 6 lists WhatsApp notifications | Phase 8 has internal WhatsApp/SMS/email interfaces/templates/logs marked ✅; §8.5 defers **live provider credentials/template approvals/webhooks/E2E delivery** to pre-go-live |
| Portals / booking website | Phase 3: **Booking Website, Customer Portal**; Month 6 “passenger display integration” | Phase 14: B2C Website + B2B Portal are current-phase, “revenue cut line”; Phase 15 online payments (Mada/STC Pay/Apple Pay, links, webhooks) + ZATCA; unchecked |
| Hajj & Umrah | Phase 3: **Hajj & Umrah Module** (30 days with booking website/portal) | Phase 13: dedicated 70-item Hajj module (seasons, pilgrim groups, movements, Nusuk integration, dashboard, trip programs) — all unchecked |
| Business rule | Annexure: **“Drivers cannot accept or reject trips. Trip assignment authority belongs only to the Operations Manager or Company Admin. Drivers receive assigned schedules and execute operational duties.”** | Phase 2.4 **contradicts this**: “Driver trip confirmation flow (accept / reject trip)” ✅ and “Trip confirmation status badge (accepted/rejected/pending)” ✅ |
| QA / acceptance | Client performs testing/UAT; 15 business days no major issues = acceptance; completion after delivery + client testing + final approval | Detailed checklists and tests per module; “Development Principles” at end; no UAT/sign-off clause |
| Security | JWT, RBAC, password hashing, HTTPS, audit logs, input validation, SQL injection protection, regular DB backup if server access provided | Cross-cutting: SQLi/XSS/CSRF/Helmet/CORS/upload validation/API key rotation/session timeout; backup UI in Phase 16.3 |
| IP / source / support | Source handover only after **100% payment**; IP transfers on full payment; **8 months technical support** after completion (clause 9 says “Six (8) Months” — inconsistent); payments non-refundable; change requests billable | No commercial/payment/support terms; defines source files/architecture and backup UI scope |

---

## 3. Lifecycle PRD self-reported checklist status

Counts are from the literal markers in `docs/prd/SEUM_DEV_LIFECYCLE.md`:

| Lifecycle phase | ✅ Done | ⬜ Open | Notes |
|---|---:|---:|---|
| Phase 0 — Foundation & Infrastructure | 53 | 0 | Auth/RBAC, multi-tenancy, audit, shell, error handling |
| Phase 1 — Fleet Management | 58 | 0 | Buses, documents, readiness, fuel, assignments, analytics |
| Phase 2 — Trip & Operations | 106 | 0 | Routes, trips, recurring, driver assignment incl. accept/reject conflict, monitoring, reports, trip types |
| Phase 3 — Driver Management | 76 | 0 | Drivers, attendance, leaves, violations, scores, payroll |
| Phase 4 — Accounting & Finance | 106 | 0 | CoA, journals, invoicing, expenses, profitability, reports, payroll, bank rec |
| Phase 5 — HR & Employee Management | 39 | 0 | Employees, attendance, payroll, leaves, contracts |
| Phase 6 — Maintenance & Workshop | 70 | 0 | Maintenance, breakdowns, parts, costs, workshops |
| Phase 7 — Bookings & Customer Service | 85 | 0 | Customers, bookings, waitlist, dashboard, communications, approval workflow, Excel import, channels |
| Phase 8 — Notifications & Communication | 39 | 5 | Internal engine/templates/logs marked done; **8.5 external provider go-live open** |
| Phase 9 — Real-Time & GPS (software side) | 65 | 0 | Socket.IO, GPS ingest, geofences, deviation, live map, speed monitoring |
| Phase 10 — AI Safety Event Integration (software) | 0 | 45 | ADAS/DMS event ingestion/scoring/dashboard/incidents |
| Phase 11 — Monitoring & Control Room | 0 | 39 | Control room, camera tiles, alert queue/SLA, video playback |
| Phase 12 — Executive Dashboards & Reporting | 0 | 46 | Executive/operational/financial/safety reports, scheduling/export |
| Phase 13 — Hajj & Umrah Module | 0 | 70 | Seasons, pilgrim groups, movements, Nusuk, dashboard, trip programs |
| Phase 14 — Customer Portals (B2C/B2B) | 0 | 23 | Public booking API, B2C website, B2B portal, public routes |
| Phase 15 — Payment & Billing | 0 | 32 | Online gateways/payment links/webhooks, ZATCA Phase 2 |
| Phase 16 — System Admin & Settings | 0 (+1 `[x]`) | 41 | Config, user mgmt, backup/restore, logs/sessions (language toggle already checked) |
| Phase 17 — Hotel & Multi-Business (Future) | 0 | 14 | Future expansion; not in contract Annexure |
| **Total** | **697** | **315** | Self-reported markers, not proof of code completion (see §6) |

**Important:** the lifecycle PRD is stale in both directions:
- It marks some things done that are only internal stubs (e.g., WhatsApp “API connection ✅” while `communicationService.ts` explicitly returns `stub: true` with no external API call).
- It leaves later phases fully unchecked even where partial implementations now exist (executive/financial/operations reports, B2B agent portal, invoice payments/journals, ZATCA QR/XML, company settings/users/audit).

---

## 4. Phase mapping: Contract Annexure A ↔ Lifecycle PRD ↔ Current code

| Contract phase / monthly milestone | Lifecycle PRD equivalents | Current code status (19 Dec 2026) | Evidence / remaining gaps |
|---|---|---|---|
| **Phase 1 (40d):** Auth, Multi-Tenant, Fleet, Trip Operations, Basic Accounting, GPS Tracking | Phase 0, 1, 2, 3 (part), 4 (part), 9 | **Built & tested (~90–95%)** | Auth/RBAC/capabilities/login tests; fleet/fuel/docs/readiness tests; trips/dispatch/assignments tests; invoices/VAT/journal/payment/bank tests; GPS/geofence/overspeed/corridor tests. Live GPS hardware feed and production latency not verified. |
| **Phase 2 (30d):** HR & Payroll, Maintenance, WhatsApp Integration, Advanced Reporting | Phase 3 (HR part), 5, 6, 8, 12 (part) | **Mostly built (~75–80%)** | HR/employee/payroll/attendance/leave/contract tests; maintenance/breakdown/parts/workshops/costs tests; reports/analytics tests. **WhatsApp/SMS are stubs** (`sendViaWhatsapp`/`sendViaSms` return `stub: true`); external provider credentials/webhook/E2E tests not done. |
| **Phase 3 (30d):** Hajj & Umrah Module, Booking Website, Customer Portal | Phase 7 (internal bookings), Phase 13, Phase 14 | **Partial (~20–25%)** | Internal bookings/customers/waitlist/tickets/import/approval built & tested; B2B **agent portal** built & tested (`agent-portal.test.ts`); generic multi-leg Umrah trip support with flights/hotels/Nusuk text fields and route types `hajj`/`umrah` exists. **Missing:** dedicated Hajj/Umrah module (pilgrim-groups page is an “under construction” placeholder; no hajj tables/APIs/movements/Nusuk sync), public booking API/site, B2C customer portal. |
| **Phase 4 (30d):** AI Chatbot Integration, OCR Processing, Predictive Analytics | No lifecycle phase (chatbot explicitly “future”; OCR/predictive absent) | **Not built (~0%)** | No code/routes/tests for chatbot, OCR/document extraction, or predictive ML. Existing analytics are descriptive dashboards/reports. |
| **Phase 5 (50d):** Camera Monitoring, Smart Scheduling, Final Optimization & Deployment | Phase 9 (smart/realtime base), Phase 10, 11, 12, 16; deployment | **Partial (~15–20%)** | Deterministic dispatch optimisation engine built & tested (`dispatch-plan-engine.test.ts`); B16 indexing/batching + migrations done; monitoring/live-map/speed/geofence pages from Phase 9 exist. **Missing:** MDVR registration/bus-device mapping, AI safety event ingest/processing/scoring, camera feeds/playback, control-room alert SLA, final deployment/go-live. |
| **Month 1:** Planning/design/foundation, auth/RBAC, company/branch/user | Phase 0, 4/16 (partial) | **Built & tested (~95%)** | Platform/auth/tenant settings/users/audit/i18n/build gates. Formal “approved architecture/UIUX” sign-off not recorded. |
| **Month 2:** Operations, fleet, driver management | Phase 1, 2, 3 | **Built & tested (~95%+)** | Fleet, trips/dispatch, assignments, drivers/licences/medical, scheduling; extensive tests. |
| **Month 3:** GPS tracking, realtime monitoring, MDVR | Phase 9 + (MDVR not in lifecycle) | **Partial (~60–65%)** | GPS ingest/current positions/history/geofences/corridor/deviation/overspeed + Socket.IO + live monitoring UI/tests built. **MDVR registration, bus-to-device mapping missing**; live GPS hardware not verified. |
| **Month 4:** AI safety & camera monitoring (DMS/ADAS/BSD/live feeds/safety analytics) | Phase 10, 11 | **Not built (~0–5%)** | Only reference manuals/datasheets exist in `refs/`. No ai_events, incidents, camera tiles, video playback, safety reports code. Adjacent driver violations/scores/driving-rest exist from Phase 3. |
| **Month 5:** Finance, HR, maintenance | Phase 4, 5, 6 | **Built & tested (~95%)** | Accounting/invoicing/VAT/payments/journals/bank rec/financial reports; employee HR/payroll/attendance/leaves/contracts; maintenance/workshops/parts/costs. ZATCA QR/XML code exists; live Fatoora onboarding pending client credentials. |
| **Month 6:** Passenger display, WhatsApp, executive dashboards, UAT, performance, deployment, training/go-live | Phase 8.5, 12, 14, 15, 16; launch | **Partial (~35–40%)** | Dashboards/reports/analytics pages and exports exist; notifications/realtime exist; **WhatsApp is stub**; **passenger display integration absent**; UAT/training/go-live/deployment not done; B16 performance optimisation code-level only (live latency pending). |

---

## 5. Key differences and document conflicts

| # | Topic | Contract | Lifecycle PRD | Actual code / impact | Priority |
|---|---|---|---|---|---|
| 1 | **Driver accept/reject trips** | Explicitly prohibited: drivers cannot accept/reject; assignment authority only Ops Manager / Company Admin | §2.4 marks “Driver trip confirmation flow (accept/reject)” and accepted/rejected badge ✅ | **Code still implements it:** `POST /operations/trips/:id/driver-confirm` (`routes/operations.ts`, `driverSelfService`), `driverConfirmTrip()` in `tripService`, notification/email asks driver to “confirm availability”, badge in `DriverScheduleView`, tests assert accept/reject in `driver-assignment.test.ts`. | **High — fix code + tests to match contract.** |
| 2 | **Hardware / camera / MDVR / ADAS / DMS / BSD / passenger displays** | Clause 5 excludes third-party hardware/services; Annexure nevertheless lists MDVR registration/mapping, camera monitoring, DMS/ADAS/BSD alerts, passenger displays | Top note: hardware excluded; Phase 10/11 define software-side AI event/control-room layers but are unchecked | No MDVR/AI-safety/camera/passenger-display code. Only reference datasheets/manuals in `refs/`. Ambiguous whether software integration layers are in or out. | **High — clarify in writing.** |
| 3 | **AI chatbot / OCR / predictive analytics** | Phase 4 (30d) explicitly includes all three | Chatbot called “future” (§7.8, Phase 14 note); OCR and predictive analytics not listed at all | Nothing implemented. | **High — scope/timeline conflict.** |
| 4 | **WhatsApp / SMS / email live delivery** | Phase 2 includes WhatsApp Integration; Month 6 lists WhatsApp notifications | Phase 8.2/8.3 marked ✅ (API connection/providers), but §8.5 defers live credentials/templates/webhooks/E2E to pre-go-live | Internal templates/logs/preferences work; `sendViaWhatsapp`/`sendViaSms` return **stub results with no external API call**. Email uses nodemailer path but live delivery unverified. | **Medium — agree provider/credentials & timeline.** |
| 5 | **Public booking website / customer portal** | Phase 3 includes Booking Website, Customer Portal | Phase 14 defines B2C Website + B2B Portal as current-phase “revenue cut line” (unchecked) | Internal bookings + **B2B agent portal** exist; no `/api/v1/public/*` endpoints, no public Next.js booking routes (`/`, `/trips`, `/book`, `/portal`), no B2C customer portal. | **High — major go-live gap.** |
| 6 | **Hajj & Umrah module** | Phase 3 lists Hajj & Umrah Module (30d with portals) | Phase 13 has 70 detailed unchecked items (seasons, pilgrims, movements, Nusuk, dashboard, trip programs) | Only generic multi-leg Umrah trip features exist (flights/hotels/Nusuk text, route types). `pilgrim-groups/page.tsx` is a Construction placeholder; no hajj APIs/tables. | **High — sell scope is mostly unbuilt.** |
| 7 | **Hajj-specific flight/hotel forms / trip program numbering** | Not detailed in contract docx | Phase 13.6 requires `trip_programs` + auto program/route numbers | Not implemented; trips have `TR-YYYY-NNNN` numbering and legs `-S1…Sn`, but no separate `PRG-YYYY-NNNN` program entity. | Medium |
| 8 | **Online payments / ZATCA** | Contract docx is silent on ZATCA and online gateway specifics (basic accounting in Phase 1) | Phase 15 (unchecked) requires Mada/STC Pay/Apple Pay, payment links/webhooks, ZATCA Phase 2 onboarding/signing/compliance | Invoice payments, receipts, journals, bank reconciliation, credit notes exist; ZATCA TLV QR + XML generation + settings exist (tested); **no online gateway/payment links/webhooks; no live Fatoora onboarding/clearance (needs client OTP/credentials)**. | **Medium–High — confirm scope and ATO.** |
| 9 | **Timeline and change requests** | 6 months working-days from 20-06-2026; extensions for client delays/approvals/credentials/feedback; changes need separate written scope/timeline | No dates; many post-signature client feedback items (Aug/Sep/Nov/Dec 2026: D1–D10, 13/15 Dec retests) layered on Phases 0–9 | Code includes many change-request features beyond original lifecycle (D5–D9, partner vehicles, per-vehicle manifests, etc.) plus 15 Dec retest fixes. Nominal six-month point is now reached while Phase 3–5 gaps remain. | **High — document approved change requests/extensions.** |
| 10 | **Roles** | Assignment authority only Ops Manager / Company Admin; drivers execute | Lists 11 roles incl. `ops_manager`, fleet, HR, finance, monitoring, executive, maintenance | Code has top-level assignable `super_admin` / `company_admin` / `operations_manager`, plus hidden legacy roles and `agent`/`employee`; sidebar now capability-filtered (B17). | Medium — keep capability map aligned; remove driver confirm. |
| 11 | **Backup & infrastructure** | Regular DB backup “if server access provided”; hosting/SSL/domains/third-party infrastructure excluded | Phase 16.3 requires in-app manual backup/schedule/restore/retention/export; Phase 16.4 log/error/performance/session viewers (all unchecked) | `docs/operations/VPS-SETUP.md` documents Supabase backups + uploads tar script; **no in-app backup/restore or log/performance viewers**. | Low–Medium — clarify ops responsibility. |
| 12 | **Support period wording** | Clause 9 says “Six (8) Months Technical Support”; later support section says 8 months | No support term | Not started (starts after delivery/go-live). | Medium — fix typo in signed agreement. |
| 13 | **Source handover / IP** | Handover only after 100% payment; IP transfers on full payment | No commercial terms | Source is in git repo; formal handover/ownership record not present; payment status not in repo. | Commercial — confirm with client. |
| 14 | **Acceptance / UAT** | Client performs testing; 15 business days without major issues = accepted; completion after client testing/final approval | Internal checklists/tests only | Automated engineering tests strong; **no deployed-build UAT, no 15-day acceptance clock started, no client sign-off**. | **High — deploy & schedule UAT.** |

---

## 6. Lifecycle PRD checklist accuracy vs actual code

| Lifecycle phase | PRD marker | Actual code status (19 Dec 2026) | Notes |
|---|---|---|---|
| 0 Foundation | 53/53 ✅ | **Done** | Auth/RBAC/multi-tenant/audit/UI/errors/i18n tests present. |
| 1 Fleet | 58/58 ✅ | **Done** | Fleet, documents, readiness, fuel, assignments, analytics tests. |
| 2 Trip & Ops | 106/106 ✅ | **Done, with one contract conflict** | Driver accept/reject (§2.4) must be removed per contract. Other subfeatures (recurring, monitoring, reports, trip types, import, smart leg regeneration) implemented/tested. |
| 3 Driver Mgmt | 76/76 ✅ | **Done** | Includes medical-fitness/expiry work from Dec retests, driving-rest, payroll, scores. |
| 4 Accounting & Finance | 106/106 ✅ | **Done (core)** | Invoices/VAT/credit notes/payments/journals/bank rec/financial reports/profitability tested; live ZATCA clearance pending. |
| 5 HR | 39/39 ✅ | **Done** | Employee attendance/leaves/contracts/payroll tests. |
| 6 Maintenance | 70/70 ✅ | **Done** | Maintenance/breakdowns/parts/workshops/costs tests; breakdown→maintenance workflow fixed in B8/B18. |
| 7 Bookings | 85/85 ✅ | **Done (internal)** | Approvals, waitlist, tickets, import, channels; public booking channel APIs not built (Phase 14). |
| 8 Notifications | 39 ✅ / 5 ⬜ | **Internal done; live providers not** | WhatsApp/SMS code is a stub despite 8.2/8.3 ✅; email path exists but live delivery unverified. |
| 9 Real-Time/GPS | 65/65 ✅ | **Software done; live devices pending** | GPS tests cover validation, geofence, corridor/deviation, overspeed, ingest; monitoring pages exist. Hardware/device provisioning still required. |
| 10 AI Safety Events | 0/45 | **Not built** | No ai_events/ingestion/pipeline/scoring/safety dashboard/incidents. |
| 11 Control Room | 0/39 | **Not built** | Phase 9 monitoring pages exist, but no full control-room multi-view/camera grid/alert queue/video playback. |
| 12 Executive/Reports | 0/46 | **Partial (~35–40%)** | Fleet/operations/trip/financial/profitability dashboards & exports exist; no full executive KPI/chart set, scheduled emailed reports/archive, safety reports. |
| 13 Hajj & Umrah | 0/70 | **Minimal (~10%)** | Generic multi-leg/flights/hotels/Nusuk text support only; dedicated module/APIs/UI missing; pilgrim-groups page is placeholder. |
| 14 Customer Portals | 0/23 | **Partial (~20%)** | B2B agent portal exists (scoped `/api/v1/agent` + `/dashboard/agent`); no public booking API, no B2C site/B2B self-service portal pages. |
| 15 Payment & Billing | 0/32 | **Partial (~35%)** | Internal invoice payments/journals/bank rec + ZATCA QR/XML generation exist; no online Mada/STC Pay/Apple Pay gateway, payment links/webhooks, ZATCA signing/onboarding live. |
| 16 System Admin & Settings | 0 (+1 `[x]`) | **Partial (~50%)** | Company settings, rate cards/seasons/travel times/allowance rules, users, audit logs, feature flags/i18n built; backup/restore UI, log/performance/session viewers and vehicle-type/trip-form customisation missing. |
| 17 Future (Hotel/Multi-business) | 0/14 | **Not built / future** | Not in contract Annexure current phases. |

---

## 7. Contract obligations vs current state

| Contract clause / requirement | Status | Evidence / gap |
|---|---|---|
| Scope as per approved PRD (clause 1 + Annexure A) | **Partial** | Core operational engine built; Contract Phases 3–5 gaps listed above. |
| 6-month timeline (clause 3) with extension for client delays | **At/over nominal date; extensions need documentation** | Signed 20-06-2026; current date 19-12-2026. Post-signature Phase 2 change requests, retest batches and pending client credentials justify documented extension. |
| Change requests (clause 4) | **Ongoing** | Many additions implemented (D1–D10, partner vehicles, manifests, VAT regressions, etc.). Ensure written approvals exist for scope/timeline. |
| Third-party services (clause 5) | **Excluded but dependencies open** | Hosting/DB (Supabase), GPS hardware/APIs, WhatsApp/SMS providers, Fatoora/ZATCA credentials, SSL/domain, cameras/MDVR are client/third-party arrangements; code-side adapters exist for some. |
| Testing & acceptance (clause 6) | **Not started (acceptance)** | Automated tests strong; UAT/deployed testing pending; 15 business-day acceptance period not triggered. |
| Project completion (clause 7) | **Not complete** | Requires all approved modules + client testing + final approval. |
| Source code handover (clause 8) | **Not triggered** | Due only after 100% payment; payment status not in repo. |
| Technical support (clause 9) | **Not started** | 8 months (document also says “Six (8) Months”) after final completion; support scope bug fixing only. |
| IP ownership (clause 10) | **Not transferred yet** | Transfers on full payment per contract. |
| Payment terms (clause 11) | **Commercial — no repo data** | Milestones non-refundable; suspension right on delayed payments. |
| Confidentiality / non-solicit / warranty / liability | **No technical evidence needed** | Standard clauses; warranty covers bugs in delivered functionality during support. |
| **Important Business Rule** (Annexure) | **NOT COMPLIANT** | Driver accept/reject API + tests + lifecycle §2.4 conflict. Must remove/gate and update tests/docs. |
| QA requirements (modular, standards, code review, functional/module/integration/UAT) | **Partially met** | Modular TS monorepo, parameterized SQL, zod validation, 1001 backend + 306 web tests, tsc/i18n/build gates, migrations verified; no formal UAT/load test, no recorded code-review sign-off. |
| Security requirements (JWT, RBAC, bcrypt, HTTPS, audit, input validation, SQLi protection, backups) | **Mostly implemented at code level; infra pending** | JWT auth + refresh, RBAC capabilities, bcrypt 12 rounds, Helmet, zod validators, parameterized pg queries, audit middleware/logging, upload auth tests, secret redaction. HTTPS/cert/backups depend on deployment/hosting; verify live. |
| Support & maintenance terms | **Not started** | 8 months after live delivery; extended maintenance/new features separately chargeable. |

---

## 8. Current verification evidence (code level)

- **Git:** `main` at `75f01b4`; `origin/main` synced. Working tree contains only user files not staged (`docs/client/CLIENT-PROGRESS-2026-12-15.md` modified, `SEUM_ERP_Developer_Terms.docx` untracked).
- **Latest automated gates (code HEAD `641d96b`; docs commit `75f01b4`):**
  - Backend Jest: **1001/1001 passed** (88 suites)
  - Web Vitest: **306/306 passed** (45 files)
  - Backend `tsc --noEmit`: **PASS**
  - Web `tsc --noEmit`: **PASS**
  - i18n check: **PASS** (169 files, 4725 literal `t()` calls; all EN/AR keys present)
  - Web production build: **PASS**
- **Migrations verified on configured DB:** phases 22, 23, 24 applied twice; phases 14/15/17/19/20/21 previously applied; data corrections verified.
- **15 December re-test:** all B2/B5/B6/B8/B10–B20/C4 findings fixed with tests (`docs/status/FIX-PLAN-15-DEC-RETEST.md`, `PDF-REPORT-AUDIT-2026-12-15.md` §E).
- **Configured-DB smokes:** TR-2026-0034 VAT 4,500 + 675 = 5,175; B2 refresh updates INV-2026-0020; B16 latency improved from ~0.9s→0.34s dispatch, ~1.3s→0.32s warm availability, ~0.64s→0.34s suggestions (round-trip bound ~300ms).
- **Not verified live:** current build on `test.seumerp.com`, UAT, browser E2E, production load/performance, live GPS device feed, WhatsApp/SMS/email delivery, Fatoora/ZATCA live onboarding/clearance, HTTPS/backups/domains.

---

## 9. Completion estimate (indicative)

These are internal planning estimates, not contractual determinations.

| Scope view | Estimate | Basis |
|---|---:|---|
| **Core operational ERP (lifecycle Phases 0–9 + parts of 12/15/16)** | **~85–90%** code complete | Most modules built/tested; remaining: live external integrations, driver-confirm removal, partial reporting/settings. |
| **Full contract Annexure A (5 phases / 6 months)** | **~40–55%** code complete | Phase-weighted (~40–45%): P1 ~90%, P2 ~75–80%, P3 ~20–25%, P4 0%, P5 ~15–20%. Monthly-milestone weighted (~55%): Month 1–2 ~95–100%, Month 3 ~60–65%, Month 4 ~0–5%, Month 5 ~95%, Month 6 ~35–40%. |
| **Live acceptance / UAT / go-live** | **0%** | Build not deployed/verified on `test.seumerp.com`; no client UAT or acceptance sign-off; support/handover not started. |

---

## 10. Recommended next actions

### Immediate — contract compliance
1. **Remove/gate driver accept/reject** per contract business rule:
   - Remove or disable `POST /operations/trips/:id/driver-confirm` (or restrict to non-driver assignment workflow).
   - Remove driver “confirm availability” notification/email wording; make assignment notification informational.
   - Remove accepted/rejected/pending badge/flow from `DriverScheduleView` / trip UI.
   - Update `driver-assignment.test.ts` and add a refused-path test proving drivers cannot accept/reject.
   - Update lifecycle PRD §2.4 status/markings to reflect the contract rule.

### Scope clarification with client (in writing)
2. Confirm whether **software-side layers** for MDVR/ADAS/DMS/BSD/cameras/control-room/passenger displays are in scope given the contract/lifecycle hardware exclusion wording.
3. Resolve **AI Chatbot / OCR / Predictive Analytics** (contract Phase 4) vs lifecycle “chatbot future” — confirm deferral/change request or include in plan.
4. Confirm **WhatsApp/SMS provider**, credentials, templates and go-live timing (internal stubs exist).
5. Confirm **public B2C/B2B booking website + customer portal** scope and target date; note lifecycle calls Phases 14–15 the “revenue cut line”.
6. Confirm **dedicated Hajj/Umrah module** scope (pilgrim groups/seasons/movements/Nusuk) vs generic multi-leg Umrah trip support.
7. Confirm **online payment gateway / ZATCA Phase 2 live onboarding** scope and credential ownership.
8. Document all post-signature changes and delivery-date extension under contract clauses 3–4; fix the “Six (8) Months” support typo in the signed agreement.

### Delivery — to reach live acceptance
9. Deploy current `main` build to `test.seumerp.com`, run phase 22/23/24 migrations on live DB, and complete browser/UAT pass; start 15-business-day acceptance clock.
10. Add/complete missing modules in order of client priority (suggested): public booking website/portal + online payments, Hajj/Umrah dedicated module, WhatsApp live provider integration, MDVR/camera/AI-event software layer, AI chatbot/OCR/predictive analytics.
11. Production hardening: live GPS device test, Fatoora sandbox→production onboarding with client OTP, production performance/load test, HTTPS/backups/log monitoring, training/go-live and handover/support formalities after payment.

---

## 11. Quick reference — key file paths

- Contract: `SEUM_ERP_Developer_Terms.docx`
- Lifecycle PRD: `docs/prd/SEUM_DEV_LIFECYCLE.md`
- Phase 1–8.1 completion summary: `docs/prd/CLIENT_UPDATE_PHASES_1-8.1.md`
- 15 Dec retest plan/proof: `docs/status/FIX-PLAN-15-DEC-RETEST.md`, `docs/status/PDF-REPORT-AUDIT-2026-12-15.md`
- Progress logs: `docs/PROGRESS.md`, `docs/status/PROGRESS.md`, `docs/status/archive/COMPLETED-VS-REMAINING-2026-12-08.md`
- VPS/deployment/backup notes: `docs/operations/VPS-SETUP.md`
- Driver-confirm implementation: `backend/src/routes/operations.ts`, `backend/src/services/tripService.ts`, `backend/src/__tests__/driver-assignment.test.ts`, `apps/web/components/DriverScheduleView.tsx`
- WhatsApp stub: `backend/src/services/communicationService.ts` (`sendViaWhatsapp`, `sendViaSms`)
- Hajj/pilgrim placeholder: `apps/web/app/dashboard/pilgrim-groups/page.tsx`
- GPS module: `backend/src/routes/gps.ts`, `backend/src/services/gpsService.ts`, `backend/src/__tests__/gps.test.ts`
- Agent portal: `backend/src/routes/agentPortal.ts`, `backend/src/services/agentPortalService.ts`, `apps/web/app/dashboard/agent/page.tsx`
