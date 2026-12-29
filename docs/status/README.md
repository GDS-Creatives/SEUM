# Status documents — index

**Last cleaned:** 29 December 2026

## Use these (current)

| Document | Purpose |
|---|---|
| `docs/PROGRESS.md` | Canonical one-line progress log (append per task) |
| `docs/status/PDF-REPORT-AUDIT-2026-12-15.md` | Point-by-point audit of the 13 Dec technical report and the 15 / 21 / 27 Dec re-test PDFs, with test evidence (section E covers the 15 Dec re-test; the 18–23 Dec and 27–29 Dec bullets cover the 21 and 27 Dec re-tests) |
| `docs/status/FIX-PLAN-27-DEC-RETEST.md` | 27 Dec re-test fix plan — all 8 bug items done (B11, B25–B31); missing-functionality list D11–D29 + D9 built at code level (29 Dec) |
| `docs/status/FEATURES-27-DEC-2026.md` | 27 Dec missing functionality (D9, D11–D29): what was built per item, commits, review fixes, verification at `41926d3`, approximations, deployment record |
| `docs/status/DEPLOY-2026-12-29.md` | Deployment log — 29 Dec 2026: `test.seumerp.com` updated to `0484111`, migrations phase22–25 applied, live smoke results |
| `docs/status/FIX-PLAN-21-DEC-RETEST.md` | 21 Dec re-test fix plan — all items done (B10, B11, B21, B22, B23, B24, and the B17/B12/D6/D8/B16 notes) |
| `docs/status/FIX-PLAN-15-DEC-RETEST.md` | 11-step fix plan for the 15 Dec re-test (all steps done — superseded by the 21 Dec plan) |
| `docs/status/CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md` | Signed contract vs lifecycle PRD comparison, gap analysis and completion estimates |
| `docs/status/MIGRATION-RUN-2026-12-15.md` | Database migration/verification log |
| `docs/status/PROGRESS.md` | Detailed historical implementation/test log (evidence, not current status) |
| `docs/operations/VPS-SETUP.md` | Deployment runbook for `test.seumerp.com` |

Also current: `docs/prd/` (PRD, lifecycle, specs, standards), `docs/client/` (dated client progress reports), `docs/status/archive/` (superseded plans/session reports — do not use for status).

## Current state at a glance (29 Dec 2026)

- **Code:** `main` includes all bugs in the 13 Dec technical report, the 15 Dec re-test, the 21 Dec re-test and the **27 Dec re-test** (B11, B25–B31) **plus the 27 Dec missing-functionality items D9 and D11–D29** (programme bookings/availability/holds/templates/per-leg details/import, assignment approval + changes/history/second driver/turn order, timeline board + dispatch counters, versioned work orders/confirmations + automatic messages/log, vehicle passenger screen + GPS, live operations, driver receipt + reminders, daily vehicle check, offline driver page, agent portal). See `FEATURES-27-DEC-2026.md`.
- **Latest regression (at `41926d3`):** backend **1445/1445** (112 suites), web **477/477** (56 files), both `tsc --noEmit`, i18n check (5,486 calls) and web production build pass; phase 25 migration applied to the configured database.
- **Live:** **deployed on 29 December 2026** — `test.seumerp.com` / `api.seumerp.com` run `0484111` (27 Dec bug fixes + all 27 Dec features) with migrations `phase22`–`phase25` applied; live smoke passed (health, new API routes 401 anonymous / 200 authenticated, new web pages 200, live-operations/dispatch-board/trip-templates smoke). Client UAT and real-device checks (vehicle tablet screen, driver phone GPS, airplane-mode offline queue, dual-driver overnight leg) are the next step; ZATCA/Fatoora onboarding and live WhatsApp/SMS providers still need client credentials. See `DEPLOY-2026-12-29.md`.
- **Known contract gaps:** dedicated Hajj/Umrah module, public booking website, B2C customer portal, AI chatbot/OCR/predictive analytics, MDVR/camera/ADAS/DMS/BSD software layers, online payment gateway, live WhatsApp/SMS provider. See the comparison doc.
- **Known approximations on the 27 Dec features:** D23 PDFs are English-labelled (Arabic message text, language stored) and email sends the role-scoped PDF link (no attachment support); D12 availability does not fold in travel-time/driving-hour buffers; D16 import supports Excel/CSV rows (no agent PDF upload); D26 Live Trips map page itself was not rewritten (positions + age are exposed). See `FEATURES-27-DEC-2026.md`.
- **Contract violation to resolve:** driver accept/reject flow still exists in code although the agreement forbids it.
