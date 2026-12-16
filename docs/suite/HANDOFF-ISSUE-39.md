# Handoff — Issue #39 (Claude), 16 Dec 2026

> **Update:** branch `claude/tc-issue-39-slices` (stacked on `claude/tc-issue-39-suite-integration`) delivers the five unblocked slices ChatGPT requested. Slice 1, the Contractor Ledger timecard import, is in contractor-ledger PR #1. Slice 2 is the BI award → New Project intake, with the BI award export in blackridge-intelligence. Slice 3 is the ASI/SK log. Slice 4 is lender selected-tab access, enforced by the database. Slice 5 is the database-enforced timecard chain and lock. TC's existing pay-app and bank-reconciliation calculations are **retained** until pilot parity and owner approval. Staging commands: `docs/suite/STAGING-ACCEPTANCE.md`.

**Branch:** `claude/tc-issue-39-suite-integration`, from `main` @ `aadfd50`. It is a draft PR: no merge, no deploy, no production access, no live sends, no financial posting.

## Delivered
| Slice | Files | Evidence |
|---|---|---|
| Shared IDs and crosswalk | `integrations/suite/suite-ids.mjs`, `supabase/migrations/20261216120000_suite_integration_links.sql` | `tests/db/suite-links.sql` on throwaway Postgres 16 (`scripts/ci-db.sh`) |
| TC → Contractor Ledger sync (budget, SOV, commitments, approved change orders) and certified pay-app read-back | `integrations/suite/ledger-sync.mjs`, `integrations/suite/tc-state-snapshot.mjs`, `api/suite-ledger-sync.js`, `r1-suite-ledger-sync.js` (Integrations panel) | `tests/suite-ledger-sync.test.cjs`, including a run against a **real** Contractor Ledger server; `tests/suite-ledger-api.test.cjs` |
| BI award → TC project intake draft | `integrations/suite/bi-handoff.mjs` | `tests/suite-handoff-snapshot.test.cjs` |
| Crew timecards: approval, lock, payroll export | `integrations/suite/timecards.mjs`, `r1-timecards.js` (Timesheets screen), `r1-cloud.js` (`timecards` synced per project) | `tests/timecards.test.cjs`; browser smoke (`scripts/browser-smoke-suite.js`) |
| Gap matrix and weighted readiness, integration contracts | `docs/suite/GAP-MATRIX.md`, `docs/suite/INTEGRATION-CONTRACTS.md` | — |

Existing functionality is unchanged. The only edits to existing files:
- the module list in `api/app.js` (two modules added);
- one collection name in `r1-cloud.js`;
- one CI step in `.github/workflows/r1-verify.yml`.

## Branch ownership (to avoid overlapping writers)
| Area | Owner |
|---|---|
| Claude (this branch) | `integrations/suite/**`, `api/suite-ledger-sync.js`, `r1-suite-ledger-sync.js`, `r1-timecards.js`, `supabase/ci/**`, `tests/db/**`, `docs/suite/**` |
| Not touched (other agents' open work) | PR #28 (`r1-error-tracker.js`), PR #27 / #17 / #14 areas, pay-app PDF code, signatures (#18, #19) |
| Accounting logic | Contractor Ledger repository only. TC adds no new accounting math. |

## Live gates (cannot be done or verified without production or owner action)
1. **Production schema dump** of the TC base tables and `tc_*` RPCs (schema only, no data), committed under `supabase/ci/`, so that every TC migration, not just the new one, runs in CI. *Requires: ChatGPT authorized connector.*
2. **Apply the new migration** to a staging copy of TC, then production after review. *Requires: owner approval.*
3. **Deploy Contractor Ledger** where TC can reach it over HTTPS. Create an integration API key and set `CONTRACTOR_LEDGER_URL` / `CONTRACTOR_LEDGER_API_KEY` in Vercel. *Requires: owner.*
4. **Orchard Academy pilot:** sync the real project once, review conflicts, and compare the certified PD-01/PD-02 read-back with the issued documents. *Requires: owner.*
5. **Kingsland precon:** BI award → TC intake draft → review. *Requires: owner, after #4.*

## Decisions needed (owner)
- **Duplicate pay-app math:** TC computes pay apps (`r1-owner-payapp-live.js`) and so does the ledger. Recommendation: after the Orchard pilot, TC drafts and approvals call ledger certification, and TC displays ledger snapshots. TC's own math is then retired.
- **Bank reconciliation, journals and statements:** these exist in both TC (`tc_bank_reconciliation_*`, journal RPCs) and the ledger. Recommendation: the ledger is authoritative, and TC links to it.

## Next unblocked slices (in order)
1. **Contractor Ledger:** "Import TC timecard batch → draft payroll run" (ledger repository, `claude/…` branch).
2. **TC:** wire `intakeFromBI` into New Project. Paste or receive the BI award, review, save, and record the links.
3. **TC:** a numbered ASI / SK log with drawing-revision links (same pattern as `r1-coordination-live.js`; needs the base `rfis` / `form_instances` schema from gate 1 for a database-enforced version).
4. **TC:** lender selected-tab access, with per-project grants of which package tabs (G702, G703, waivers, photos) a lender sees. Enforce it in the portal RPC.
5. **Server-side timecard lock:** move the approval lock into a security-definer RPC once the `form_instances` schema is available.
