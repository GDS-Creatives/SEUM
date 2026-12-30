# Status documents — index

**Last cleaned:** 30 December 2026

## Use these (current)

| Document | Purpose |
|---|---|
| `docs/PROGRESS.md` | Canonical one-line progress log (append per task) |
| `docs/status/PDF-REPORT-AUDIT-2026-12-15.md` | Point-by-point audit of the 13 Dec technical report and the 15 / 21 / 27 / 29 Dec re-test PDFs, with test evidence (section E covers the 15 Dec re-test; the 18–23 Dec, 27–29 Dec and 30 Dec bullets cover the 21, 27 and 29 Dec re-tests) |
| `docs/status/FIX-PLAN-29-DEC-RETEST.md` | 29 Dec re-test (B32–B39) fix plan & delivery — all 8 defects fixed and deployed 30 Dec 2026 at `b1170c4` |
| `docs/status/FIX-PLAN-27-DEC-RETEST.md` | 27 Dec re-test fix plan — all 8 bug items done (B11, B25–B31); missing-functionality list D11–D29 + D9 built and deployed 29 Dec |
| `docs/status/FEATURES-27-DEC-2026.md` | 27 Dec missing functionality (D9, D11–D29): what was built per item, commits, review fixes, verification at `41926d3`, approximations, deployment record |
| `docs/status/DEPLOY-2026-12-29.md` | Deployment log — 29 Dec 2026: `test.seumerp.com` updated to `0484111`, migrations phase22–25 applied, live smoke results |
| `docs/status/FIX-PLAN-21-DEC-RETEST.md` | 21 Dec re-test fix plan — all items done (B10, B11, B21, B22, B23, B24, and the B17/B12/D6/D8/B16 notes) |
| `docs/status/FIX-PLAN-15-DEC-RETEST.md` | 11-step fix plan for the 15 Dec re-test (all steps done — superseded by the 21 Dec plan) |
| `docs/status/CONTRACT-VS-LIFECYCLE-COMPARISON-2026-12-19.md` | Signed contract vs lifecycle PRD comparison, gap analysis and completion estimates |
| `docs/status/MIGRATION-RUN-2026-12-15.md` | Database migration/verification log |
| `docs/status/PROGRESS.md` | Detailed historical implementation/test log (evidence, not current status) |
| `docs/operations/VPS-SETUP.md` | Deployment runbook for `test.seumerp.com` |

Also current: `docs/prd/` (PRD, lifecycle, specs, standards), `docs/client/` (dated client progress reports), `docs/status/archive/` (superseded plans/session reports — do not use for status).

## Current state at a glance (30 Dec 2026)

- **Code:** `main` includes the 13 Dec technical report fixes, the 15/21/27 Dec re-test fixes, the **27 Dec missing-functionality items D9 and D11–D29**, and the **29 Dec re-test fixes B32–B39** (2026-12-30, `b1170c4`). See `FEATURES-27-DEC-2026.md` and `FIX-PLAN-29-DEC-RETEST.md`.
- **Latest regression (at `b1170c4`):** backend **1502/1502** (114 suites), web **493/493** (57 files), both `tsc --noEmit`, i18n check (5,519 calls) and web production build pass.
- **Live:** **redeployed on 30 December 2026** — `test.seumerp.com` / `api.seumerp.com` run `27f6aaa` (27 Dec features + B32–B39 fixes + fresh-context review fixes; phase22–phase25 already applied, no new migration needed). Data backfill repaired stale `pickup_at`/trip start values and set demo driver base cities. Live smoke passed for B32–B39 routes and documents. **B38 email sending still needs SMTP provider credentials on the server** (`SMTP_USER`/`SMTP_PASS` are empty) before Resend can reach "Sent"; everything else is live-verified. Client UAT and real-device checks (vehicle tablet screen, driver phone GPS, airplane-mode offline queue, dual-driver overnight leg) remain; ZATCA/Fatoora onboarding and live WhatsApp/SMS providers still need client credentials. See `FIX-PLAN-29-DEC-RETEST.md`.
- **Known contract gaps:** dedicated Hajj/Umrah module, public booking website, B2C customer portal, AI chatbot/OCR/predictive analytics, MDVR/camera/ADAS/DMS/BSD software layers, online payment gateway, live WhatsApp/SMS provider. See the comparison doc.
- **Known approximations / remaining gaps:** D23 PDFs are English-labelled (Arabic names/arrows now render via bundled Amiri font in leg documents + agent portal PDFs; other PDF generators still use Helvetica for Arabic) and email now attaches the role-scoped PDF; D12 availability does not fold in travel-time/driving-hour buffers; D16 import supports Excel/CSV rows (no agent PDF upload); D26 Live Trips map page itself was not rewritten (positions + age are exposed); B38 live email delivery awaits SMTP credentials. See `FEATURES-27-DEC-2026.md` and `FIX-PLAN-29-DEC-RETEST.md`.
- **Contract violation to resolve:** driver accept/reject flow still exists in code although the agreement forbids it.
