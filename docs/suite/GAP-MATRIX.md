# TotalConnect gap matrix and readiness (Issue #39) — 16 Dec 2026

**Update (branch `claude/tc-issue-39-slices`):** slices 2–5 moved rows 3, 6, 10 and 18 to **L**. Rows 10 and 18 are now enforced by the database (migration `20261216130000`, tested on Postgres). Weighted readiness rises **0.49 → 0.55**. See the table at the end.

**Basis.**
- Repository `main` @ `aadfd50` plus branch `claude/tc-issue-39-suite-integration`. Production (Supabase `swabdflpuvhsrqktvbaa`) was **not** accessed.
- The production base schema (projects, profiles, company_users, project_members, rfis, submittals, form_instances, and the `tc_*` RPCs used by the finance and pay-app screens) is not in this repository. Anything that depends on it is graded "Implemented (unverified)" at best.

**Evidence levels and the weight each earns in the readiness score:**

| Level | Meaning | Weight |
|---|---|---|
| **P** — production-verified | Confirmed on real use | 1.0 |
| **L** — locally verified | Passes automated tests against real code (including a live local Contractor Ledger server and a real Postgres) | 0.7 |
| **I** — implemented, not verified here | Present in `main`; it depends on production RPCs or tables this session cannot reach | 0.4 |
| **Pa** — partial | Some of it exists | 0.2 |
| **M** — missing | Absent | 0 |

The **Reuse** column names the module that should own the function, so it is not built twice.

| # | Capability | TC today (evidence) | Reuse | Level | This branch |
|---|---|---|---|---|---|
| 1 | Shared project/company/contact IDs | None across apps. `r1-suite-integration.js` has an event outbox only | — | Pa → **L** | `tc_suite_links` crosswalk plus deterministic ledger IDs (`integrations/suite/suite-ids.mjs`). Idempotent; migration tested on Postgres |
| 2 | Tenant / role permissions | Project access migrations (`20261015152653…154544`), `tc-access-role-bases.js`, `data/project-role-permissions.json`, tests `project-permissions.test.cjs` | — | I | Suite tables follow company scope (members read; only admins and executives sync). RLS tested |
| 3 | Project setup | `r1-new-project-intake-safe.js`, `api/project-intake.js` (AI extraction with source quotes) | BI award → intake | I | `bi-handoff.mjs`: BI award becomes a TC intake draft. Only real fields and verified contacts are carried |
| 4 | Documents / revisions | `r1-document-import.js`, `r1-drawing-upload-live.js`, `r1-bulk-project-documents.js`, `r1-issued-document-integrity-safe.js` | BI document revision policy | I | — |
| 5 | RFI / submittal logs | `r1-coordination-live.js` with migration `20261015143106` and `tests/coordination-acceptance.sql` | — | I | — |
| 6 | ASI / SK logs | Only as form types (`enterprise-forms-v5.js`) and references in change controls; no numbered log | — | Pa | Next slice (see handoff) |
| 7 | Procurement | `r1-procurement-forms-safe.js`; `procurement` and `purchases` collections | — | I | — |
| 8 | Schedules | `state.schedule` with persistence-health checks; P6/MS Project import is listed as "backend connector required" | — | Pa | — |
| 9 | Daily field logs | `r1-daily-meeting-forms-safe.js`, `r1-field.js`, `fieldReports` | — | I | — |
| 10 | Timecards | Prompt-based `addTime` only: no crew entry, approval or payroll export | Ledger payroll | M → **L** | Crew timecards with foreman → PM approval, approved entries locked, a 24-hour duplicate guard, and a once-only pay-period export in the ledger payroll allocation format (`timecards.mjs`, `r1-timecards.js`). Browser smoke passed |
| 11 | Correspondence | `correspondence` collection, `r1-warranty-correspondence.js`, transmittals | — | I | — |
| 12 | Owner / sub / lender portals | `r1-owner-portal-access.js`, `r1-secure-subcontractor-portal.js`, `r1-subcontractor-portal-*` | Ledger portals for billing | I | — |
| 13 | Contracts / commitments | `r1-subcontract-*` (assembly → issue → execution → post-execution), `subcontractCommitments` | Ledger commitments | I → **L** (sync) | Executed commitments sync to the ledger as vendors and commitments |
| 14 | Change approvals | `r1-change-controls.js`, `changeOrders` (owner status) | Ledger change orders | I → **L** (sync) | Approved change orders sync. An approved ledger change order is never regressed by TC |
| 15 | Budget / SOV / WIP sync | `r1-cost-codes-live.js` (CSI), `tc-sov-editor.js`, WIP screens | **Ledger is the authority** for actuals and WIP | Pa → **L** | Budget and SOV push. Billed SOV values are protected, ledger-only fields preserved, concurrent edits refused (409) |
| 16 | G702/G703, retainage, carry-forward | TC computes its own (`r1-owner-payapp-live.js`, `r1-g702-g703.js`, `payapp-reconciliation.mjs`) | **Ledger certified snapshots** | I → **L** (read-back) | TC reads certified ledger pay apps read-only and checks carry-forward. Duplicate pay-app math in TC should retire after the pilot (decision needed) |
| 17 | Native signature chain | `r1-training-signature-trial.js`, sign boxes "PENDING", Issues #18 and #19 open | — | Pa | Not touched (owner directive: no simulated signatures) |
| 18 | Lender selected-tab access | Lender approval text in the pay-app review; no per-tab grant model | Ledger lender portal | Pa | Next slice |
| 19 | Banking / payment reconciliation | `r1-bank-reconciliation.js`, `r1-bank-statement-csv-import.js`, `tc_bank_reconciliation_*` RPCs | **Ledger** (bank import, matching, reconciliation) | I (duplicate) | Recommend routing to the ledger; no new code |
| 20 | Closeout / warranty | `r1-closeout-*`, `r1-warranty-*` (8 modules), owner warranty portal | — | I | — |

## Milestone-weighted readiness

Weights follow the owner's priorities in Issue #39: finance and identity first.

| Milestone | Weight | Rows | Score before | Score after this branch |
|---|---|---|---|---|
| M1 Identity and permissions | 15% | 1, 2 | 0.30 | 0.55 |
| M2 Setup and documents | 10% | 3, 4 | 0.40 | 0.40 (handoff mapping at L is not counted until wired to the intake UI) |
| M3 Coordination logs | 10% | 5, 6 | 0.30 | 0.30 |
| M4 Field: schedules, daily logs, timecards | 10% | 8, 9, 10 | 0.20 | 0.43 |
| M5 Procurement, contracts, change approvals | 15% | 7, 13, 14 | 0.40 | 0.60 |
| M6 Financial sync: budget, SOV, WIP, G702/G703 | 20% | 15, 16 | 0.30 | 0.70 |
| M7 Portals, signatures, lender tabs | 10% | 12, 17, 18 | 0.27 | 0.27 |
| M8 Banking / payment reconciliation | 5% | 19 | 0.40 | 0.40 |
| M9 Closeout / warranty | 5% | 20 | 0.40 | 0.40 |
| **Weighted readiness** | 100% | | **0.32** | **0.49** |

These scores measure evidence, not production readiness. **Production readiness requires the "P" level, which needs the live gates in `HANDOFF-ISSUE-39.md`.**

## After slices 2–5
| Milestone | Weight | Score |
|---|---|---|
| M1 Identity and permissions | 15% | 0.55 |
| M2 Setup and documents | 10% | 0.55 — row 3: a BI award file in New Project fills only real fields, with sources (browser-tested) |
| M3 Coordination logs | 10% | 0.55 — row 6: numbered ASI/SK log, numbers never reused, cost/time impact needs a linked change order |
| M4 Field | 10% | 0.43 — row 10: database-enforced timecard chain and lock (`tc_timecard_action`) |
| M5 Procurement, contracts, change approvals | 15% | 0.60 |
| M6 Financial sync | 20% | 0.70 |
| M7 Portals, signatures, lender tabs | 10% | 0.43 — row 18: lender sees only granted sections (`tc_lender_tabs`); the PM grants them. The full lender package viewer does not exist yet; the dashboard lists only granted sections. |
| M8 Banking | 5% | 0.40 |
| M9 Closeout / warranty | 5% | 0.40 |
| **Weighted readiness** | | **0.55** |
