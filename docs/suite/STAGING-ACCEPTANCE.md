# Staging acceptance commands (TotalConnect suite slices)

Run these against a **staging** copy of TotalConnect, never production. Each step names what has to be true.

## 0. Prerequisites
```bash
export STAGING_DB_URL='postgresql://…staging…'          # Supabase staging connection string (owner holds this)
export STAGING_APP=https://<tc-staging>.vercel.app         # Vercel preview of PR #40 / #41
export LEDGER=https://<ledger-staging>                     # Contractor Ledger staging (see contractor-ledger docs/DEPLOY.md)
```

## 1. Database migrations
These are additive: new tables, functions and policies only. No existing data is changed.
```bash
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261216120000_suite_integration_links.sql
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261216130000_lender_tabs_and_timecards.sql
```
**Pass:** both files apply without errors, and running them a second time also succeeds (both are rerunnable).

**Rollback:** `drop table` the new `tc_suite_*`, `tc_lender_tab_grants` and `tc_timecards` tables and their functions. Nothing else depends on them.

## 2. Database rules on staging (synthetic rows inside a rolled-back transaction)
```bash
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f tests/db/suite-links.sql
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f tests/db/lender-timecards.sql
```
**Pass:** each script ends with "all checks passed".

The scripts insert fixture profiles, companies and projects with fixed UUIDs, then roll back. If the real `profiles`, `projects` or `project_members` tables have extra NOT NULL columns, add those columns to the inserts. This is exactly what gate 1 (schema dump) will settle.

## 3. Contractor Ledger link
1. In the ledger: Users & access → Integration API keys → create "TotalConnect".
2. In Vercel (staging) set `CONTRACTOR_LEDGER_URL=$LEDGER` and `CONTRACTOR_LEDGER_API_KEY=clk_…`, then redeploy.
3. Sign in to `$STAGING_APP` as a company admin, open a **test** project, then go to Integrations → **Sync open project to ledger**.

**Pass:**
- the status says "Synced";
- the ledger shows project `tc-<uuid>` with the SOV and budget;
- a second click reports no changes;
- a project employee (not an admin) gets "Only company administrators or executives…".

## 4. Field and coordination slices (browser)
| Slice | Steps | Pass |
|---|---|---|
| Timecards | Timesheets → Crew timecards: the foreman adds and submits; the PM approves; then export a period | The row is locked after approval. The JSON batch downloads. A second export of the same period finds nothing. |
| Timecards → payroll | Ledger → Payroll → TotalConnect timecards → upload the batch → **Create draft pay run** | Draft run with hours by job and cost code. The batch shows "Imported". |
| ASI / SK | Drawings → ASI / SK log: log 2 ASIs, then try to mark a cost-impact ASI incorporated | Numbered ASI-001 and ASI-002. "Incorporated" is refused until a change order is entered. |
| BI award | New Project → Scan with AI → attach the award JSON from Blackridge Intelligence | Name, address and owner are filled with a BI source note. Contract value stays blank, with a "reference only" note. |
| Lender tabs | Pay Applications → Lender access: grant G702 and lien waivers to the test lender. Then sign in as that lender → Lender Dashboard | Only those two sections are listed. A different lender sees none. |

## 5. Automated checks
These can be rerun anywhere:
```bash
node --test tests/*.cjs tests/*.test.js                               # 68 tests
CL_DIR=../contractor-ledger node --test tests/suite-ledger-sync.test.cjs   # against a real ledger server
bash scripts/ci-db.sh                                                  # throwaway Postgres 16
node scripts/browser-smoke-suite.js                                    # needs Playwright
```
