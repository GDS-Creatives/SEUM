# Status documents — index

**Last cleaned:** 23 December 2026

## Use these (current)

| Document | Purpose |
|---|---|
| `docs/PROGRESS.md` | Canonical one-line progress log (append per task) |
| `docs/status/PDF-REPORT-AUDIT-2026-12-15.md` | Point-by-point audit of the 13 Dec technical report and the 15 / 21 Dec re-test PDFs, with test evidence (section E covers the 15 Dec re-test; the 18–23 Dec update bullet covers the 21 Dec re-test) |
| `docs/status/FIX-PLAN-21-DEC-RETEST.md` | 21 Dec re-test fix plan — all items done (B10, B11, B21, B22, B23, B24, and the B17/B12/D6/D8/B16 notes) |
| `docs/status/FIX-PLAN-15-DEC-RETEST.md` | 11-step fix plan for the 15 Dec re-test (all steps done — superseded by the 21 Dec plan) |
| `docs/status/CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md` | Signed contract vs lifecycle PRD comparison, gap analysis and completion estimates |
| `docs/status/MIGRATION-RUN-2026-12-15.md` | Database migration/verification log |
| `docs/status/PROGRESS.md` | Detailed historical implementation/test log (evidence, not current status) |
| `docs/operations/VPS-SETUP.md` | Deployment runbook for `test.seumerp.com` |

Also current: `docs/prd/` (PRD, lifecycle, specs, standards), `docs/client/` (dated client progress reports), `docs/status/archive/` (superseded plans/session reports — do not use for status).

## Current state at a glance (23 Dec 2026)

- **Code:** `main` at `2a8e526`; every finding in the 13 Dec technical report, the 15 Dec re-test and the 21 Dec re-test PDF is implemented and covered by automated tests at code level.
- **Latest regression:** backend **1016/1016** (90 suites), web **319/319** (46 files), both `tsc --noEmit`, i18n check (4,735 calls) and web production build pass.
- **Live:** the current build is **not deployed** to `test.seumerp.com`; live verification, real-phone PWA run, ZATCA/Fatoora onboarding and client UAT are pending.
- **Known contract gaps:** dedicated Hajj/Umrah module, public booking website, B2C customer portal, AI chatbot/OCR/predictive analytics, MDVR/camera/ADAS/DMS/BSD software layers, passenger displays, online payment gateway, live WhatsApp/SMS provider. See the comparison doc.
- **Contract violation to resolve:** driver accept/reject flow still exists in code although the agreement forbids it.
