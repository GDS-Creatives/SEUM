# Status documents — index

**Last cleaned:** 19 December 2026

## Use these (current)

| Document | Purpose |
|---|---|
| `docs/PROGRESS.md` | Canonical one-line progress log (append per task) |
| `docs/status/PDF-REPORT-AUDIT-2026-12-15.md` | Point-by-point audit of the 13 Dec technical report and 15 Dec re-test PDFs, with test evidence (section E covers the 15 Dec re-test) |
| `docs/status/FIX-PLAN-15-DEC-RETEST.md` | 11-step fix plan for the 15 Dec re-test (all steps done) |
| `docs/status/CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md` | Signed contract vs lifecycle PRD comparison, gap analysis and completion estimates |
| `docs/status/MIGRATION-RUN-2026-12-15.md` | Database migration/verification log |
| `docs/status/PROGRESS.md` | Detailed historical implementation/test log (evidence, not current status) |
| `docs/operations/VPS-SETUP.md` | Deployment runbook for `test.seumerp.com` |

Also current: `docs/prd/` (PRD, lifecycle, specs, standards), `docs/client/` (dated client progress reports), `docs/status/archive/` (superseded plans/session reports — do not use for status).

## Current state at a glance (19 Dec 2026)

- **Code:** `main` at `75f01b4` + local follow-ups; every finding in the 13 Dec technical report and 15 Dec re-test PDF is implemented and covered by automated tests at code level.
- **Latest regression:** backend **1002/1002** (88 suites), web **306/306** (45 files), both `tsc --noEmit`, i18n check (4,725 calls) and web production build pass (after the final timeout-guard commit).
- **Live:** the current build is **not deployed** to `test.seumerp.com`; live verification, real-phone PWA run, ZATCA/Fatoora onboarding and client UAT are pending.
- **Known contract gaps:** dedicated Hajj/Umrah module, public booking website, B2C customer portal, AI chatbot/OCR/predictive analytics, MDVR/camera/ADAS/DMS/BSD software layers, passenger displays, online payment gateway, live WhatsApp/SMS provider. See the comparison doc.
- **Contract violation to resolve:** driver accept/reject flow still exists in code although the agreement forbids it.
