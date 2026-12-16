# Suite integration contracts v1 — TotalConnect · Contractor Ledger · Blackridge Intelligence

The three applications stay independently deployable. TotalConnect (TC) becomes the unified platform by **linking** to the other two, not by copying their functions.

## System of record
| Data | Owner | Others |
|---|---|---|
| Project / company / contact identity | **TC** (`tc_suite_links` crosswalk) | CL and BI keep their own IDs, linked once in the crosswalk |
| Leads, discovery, bidding marketplace, private bids, leveling | **BI** | TC receives the awarded project (handoff) |
| Project setup, SOV lines, budget by cost code, commitments, change approvals | **TC** | Pushed to CL |
| Pay-application math, certified snapshots, retainage, AR/AP, GL, payroll, bank reconciliation, WIP actuals | **CL** | TC reads certified snapshots read-only |
| Field timecards (crew hours by project and cost code) | **TC** | Exported per pay period to CL payroll |

## Identifiers (`integrations/suite/suite-ids.mjs`)
| TC entity | CL record ID |
|---|---|
| project `<uuid>` | `tc-<uuid>` |
| company | `tc-co-<id>` |
| contact | `tc-ct-<id>` |
| SOV line | `tc-sov-<id>` |
| commitment | `tc-cm-<id>` |
| change order | `tc-chg-<id>` |

- Projects that began in BI already use `bi-<projectId>` in CL. Both forms are recognised.
- The crosswalk (`public.tc_suite_links`) is unique per (company, entity, TC ID, system, external ID) and per (company, system, entity, external ID), so backfills and repeated syncs never duplicate.

## TC → CL push (`integrations/suite/ledger-sync.mjs`, endpoint `POST /api/suite-ledger-sync`)
- **Request:** `{project_id, idempotency_key, snapshot}`. The snapshot comes from `snapshotFromTcState()`.
- **Authorization:** the caller must be a company admin or executive. This is checked in the database by `tc_suite_begin_sync`, using the caller's token.
- **Idempotency:** the same `idempotency_key` replays the stored result and sends nothing. Only one run per project at a time, with a 10-minute window.
- **Configuration:** server environment `CONTRACTOR_LEDGER_URL` and `CONTRACTOR_LEDGER_API_KEY` (a CL integration key). If they are missing, the endpoint returns 503 and nothing is sent.
- **Rules:**
  - Deterministic IDs, and writes send `ifVersion` (a concurrent CL edit gives 409).
  - Ledger-only fields are preserved, and blank TC fields never erase ledger data.
  - SOV lines are never deleted.
  - The value of a billed SOV line is never changed: the change becomes a conflict to resolve with a change order.
  - An approved CL change order is never moved back to pending.
  - Nothing posts to the GL.
- **Response:** `{ok, run, written[], conflicts[], warnings[], certifiedPayApps[], carryForwardIssues[]}`. The run is stored in `tc_suite_sync_runs`.

## CL → TC read-back
- `readCertifiedPayApps()` returns locked, certified pay applications only, from the frozen `snap`. Each maps to G702 lines 1–9.
- `carryForwardIssues()` checks that each app's "previous certificates" equals the prior app's "earned less retainage".

## BI → TC handoff (`integrations/suite/bi-handoff.mjs`)
- **Input:** the BI project created by `POST /api/projects/from-opportunity`, its opportunity, and its contacts.
- **Output:**
  - a TC new-project intake draft with source references;
  - contacts, only those that are verified or published;
  - crosswalk links;
  - a list of missing fields.
- **Reference only:** a reported project value is kept as a reference, never as a contract sum.

## TC timecards → CL payroll (`integrations/suite/timecards.mjs`)
- **Batch format:** `{kind:'totalconnect.timecards', contractVersion:'1.0', batchId, periodStart, periodEnd, entryIds[], checks:[{employee, employeeId, hours:{reg,ot}, alloc:[{projectId:'tc-<uuid>', costCode, hours}]}], pendingApproval}`.
- **What the batch contains:** approved entries only. Each entry is exported once.
- **Matches CL:** `checks[].hours` and `checks[].alloc` match the CL payroll run structure. `employeeId` maps to the CL employee through the crosswalk (entity `contact`).
- **CL import side:** an "Import TC timecard batch → draft payroll run" action in CL is the next CL change (tracked in the handoff).

## Verification
| Command | What it checks |
|---|---|
| `node --test tests/*.cjs tests/*.test.js` | Mapping, endpoint, handoff, timecards |
| `CL_DIR=<contractor-ledger checkout> node --test tests/suite-ledger-sync.test.cjs` | Against a **real** CL server: push, idempotency, API key refused on pay apps (403), certified read-back, billed-line protection, concurrent-edit conflict |
| `bash scripts/ci-db.sh` | Crosswalk and sync-run rules on a throwaway Postgres 16: idempotent runs, one run at a time, company isolation, no direct writes, employees cannot sync |
| `node scripts/browser-smoke-suite.js` | Needs Playwright. Loads the modules in Chromium and runs the timecard approval and the ledger snapshot |
