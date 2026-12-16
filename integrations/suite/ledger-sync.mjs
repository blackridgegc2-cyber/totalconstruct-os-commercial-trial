// TotalConnect → Contractor Ledger synchronization (integration contract v1).
//
// Direction and ownership
//  - TC owns: project identity and setup, SOV lines, budget by cost code, commitments (subcontracts/POs)
//    and change-order approvals. TC pushes these to the ledger.
//  - The ledger owns: pay-application math and certified snapshots, AR/AP, GL, payroll, bank
//    reconciliation, WIP actuals. TC reads these back; it never recalculates or overwrites them.
//
// Safety rules (enforced here and by the ledger server)
//  - Deterministic IDs (suite-ids.mjs) make every push idempotent; a repeated push is "unchanged".
//  - Writes send ifVersion; a concurrent edit in the ledger returns a conflict instead of being overwritten.
//  - Ledger-only fields on a project (agreements, transfers, ledger notes, anything not listed in
//    TC_OWNED_PROJECT_FIELDS) are preserved on every push.
//  - SOV lines that exist in the ledger are never deleted by a push. A line missing from TC is reported
//    as a conflict for a person to resolve (it may already be billed).
//  - A scheduled value is never changed on a line that is already billed on a certified pay application;
//    that change must go through an approved change order. Reported as a conflict, not applied.
//  - Nothing posts to the general ledger: projects, vendors and change orders are setup records.
//  - Sync time is recorded in TotalConnect (tc_suite_sync_runs), not in the ledger record, so an
//    unchanged project produces no new ledger version.
import {ledgerId} from './suite-ids.mjs';

export const CONTRACT_VERSION = '1.0';
export const TC_OWNED_PROJECT_FIELDS = Object.freeze(['num', 'name', 'address', 'status', 'billing', 'retPct', 'contractSum', 'contractType', 'contractDate',
  'ownerName', 'ownerContact', 'ownerEmail', 'ownerPhone', 'ownerAddr', 'lenderName', 'lenderContact', 'lenderEmail', 'lenderPhone', 'lenderAddr', 'architect', 'budget', 'commits', 'source']);
const money = v => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const text = v => (v == null ? '' : String(v).trim());
const pct = v => { if (v === '' || v == null) return ''; const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 100 ? n : ''; };
const STATUS = {active: 'active', precon: 'bidding', preconstruction: 'bidding', bidding: 'bidding', complete: 'complete', closed: 'closed', 'on hold': 'active'};
const CO_STATUS = {approved: 'approved', executed: 'approved', pending: 'pending', submitted: 'pending', draft: 'pending', rejected: 'rejected', void: 'void'};

// Validates and normalizes a TC project snapshot. Returns {errors, warnings} — nothing is invented:
// missing contract data stays empty and is listed as a warning.
export function validateSnapshot(s = {}) {
  const errors = [], warnings = [];
  const p = s.project || {};
  if (!text(p.id)) errors.push('project.id is required');
  if (!text(p.name)) errors.push('project.name is required');
  const sov = Array.isArray(s.sov) ? s.sov : [];
  const ids = new Set();
  for (const [i, l] of sov.entries()) {
    if (!text(l.id)) errors.push(`sov[${i}].id is required`);
    else if (ids.has(l.id)) errors.push(`sov[${i}].id duplicates ${l.id}`); else ids.add(l.id);
    if (!Number.isFinite(Number(l.scheduledValue))) errors.push(`sov[${i}].scheduledValue must be a number`);
    if (!text(l.costCode)) warnings.push(`SOV line ${l.itemNo || i + 1} has no cost code`);
  }
  if (!sov.length) warnings.push('No schedule of values yet — the ledger project is created without SOV lines');
  if (p.contractValue == null || p.contractValue === '') warnings.push('Contract sum is not set in TotalConnect');
  else if (sov.length && Math.abs(sov.reduce((t, l) => t + money(l.scheduledValue), 0) - money(p.contractValue)) > 0.5) warnings.push('SOV total does not equal the contract sum');
  for (const [i, c] of (s.commitments || []).entries()) { if (!text(c.id)) errors.push(`commitments[${i}].id is required`); if (!text(c.vendor?.id)) errors.push(`commitments[${i}].vendor.id is required`); }
  for (const [i, c] of (s.changeOrders || []).entries()) { if (!text(c.id)) errors.push(`changeOrders[${i}].id is required`); if (c.sovLineId && !ids.has(c.sovLineId)) errors.push(`changeOrders[${i}] points to an unknown SOV line`); }
  return {errors, warnings};
}

// Pure mapping: TC snapshot → ledger records. `existing` is the current ledger project (or null) and
// `billedLineIds` the SOV line IDs already billed on certified pay applications.
export function mapToLedger(s, {existing = null, billedLineIds = new Set(), now = new Date().toISOString()} = {}) {
  const p = s.project;
  const pid = ledgerId('project', p.id);
  const conflicts = [];
  const incoming = (s.sov || []).map(l => ({
    id: ledgerId('sov_line', l.id), item: text(l.itemNo), desc: text(l.description), costCode: text(l.costCode),
    scheduled: money(l.scheduledValue), retPct: pct(l.retainage)
  }));
  const byId = new Map(incoming.map(l => [l.id, l]));
  // Preserve ledger-side SOV line fields (payee, extDesc, agreement, hdr, ...) and never drop lines.
  const sov = [];
  for (const cur of existing?.sov || []) {
    const next = byId.get(cur.id);
    if (!next) {
      sov.push(cur);
      if (String(cur.id).startsWith('tc-sov-')) conflicts.push({type: 'sov_line_missing_in_tc', lineId: cur.id, message: `SOV line ${cur.item || cur.id} exists in the ledger but not in TotalConnect; it was kept.`});
      continue;
    }
    byId.delete(cur.id);
    if (billedLineIds.has(cur.id) && money(cur.scheduled) !== next.scheduled) {
      conflicts.push({type: 'billed_line_value_change', lineId: cur.id, ledger: money(cur.scheduled), tc: next.scheduled, message: `SOV line ${cur.item || cur.id} is already billed; change its value with an approved change order.`});
      sov.push({...cur, ...next, scheduled: money(cur.scheduled)});
    } else sov.push({...cur, ...next});
  }
  for (const l of incoming) if (byId.has(l.id)) sov.push(l);
  const own = {
    num: text(p.job), name: text(p.name), address: text(p.address), status: STATUS[text(p.status).toLowerCase()] || existing?.status || 'active',
    billing: existing?.billing || 'aia', retPct: pct(p.retainage) === '' ? (existing?.retPct ?? '') : pct(p.retainage),
    contractSum: p.contractValue == null || p.contractValue === '' ? (existing?.contractSum ?? '') : money(p.contractValue),
    contractType: text(p.contractType), contractDate: text(p.contractDate),
    ownerName: text(p.owner?.name), ownerContact: text(p.owner?.contact), ownerEmail: text(p.owner?.email), ownerPhone: text(p.owner?.phone), ownerAddr: text(p.owner?.address),
    lenderName: text(p.lender?.name), lenderContact: text(p.lender?.contact), lenderEmail: text(p.lender?.email), lenderPhone: text(p.lender?.phone), lenderAddr: text(p.lender?.address),
    architect: text(p.architect),
    budget: (s.budget || []).map(b => ({costCode: text(b.costCode), costType: text(b.costType) || 'S', amount: money(b.amount)})),
    commits: (s.commitments || []).map(c => ({id: ledgerId('commitment', c.id), vendorId: ledgerId('company', c.vendor.id), costCode: text(c.costCode), amount: money(c.amount), scope: text(c.scope)})),
    source: {system: 'totalconnect', contractVersion: CONTRACT_VERSION, tcProjectId: p.id, companyId: text(p.company_id) || null}
  };
  // Keep the ledger value when TC has no value for a contract field (never blank out ledger data).
  for (const k of Object.keys(own)) if (own[k] === '' && existing && existing[k] !== undefined && existing[k] !== '') own[k] = existing[k];
  const project = {...(existing || {}), ...own, sov};
  const vendors = [];
  const seen = new Set();
  for (const c of s.commitments || []) {
    const id = ledgerId('company', c.vendor.id); if (seen.has(id)) continue; seen.add(id);
    vendors.push({id, data: {name: text(c.vendor.name), kind: c.vendor.kind || 'sub', is1099: c.vendor.is1099 ?? null, email: text(c.vendor.email), source: {system: 'totalconnect', tcCompanyId: c.vendor.id}}});
  }
  const changeorders = (s.changeOrders || []).map(c => ({id: ledgerId('change_order', c.id), data: {
    projectId: pid, num: text(c.number), desc: text(c.description), amount: money(c.amount), cost: money(c.cost),
    status: CO_STATUS[text(c.status).toLowerCase()] || 'pending', approvedDate: text(c.approvedDate),
    lineId: c.sovLineId ? ledgerId('sov_line', c.sovLineId) : '', source: {system: 'totalconnect', tcChangeOrderId: c.id}
  }}));
  return {projectId: pid, project, vendors, changeorders, conflicts};
}

// Minimal HTTP client for the ledger's integration API (Bearer API key). `fetchImpl` is injectable.
export function ledgerClient({baseUrl, apiKey, fetchImpl = globalThis.fetch}) {
  if (!/^https?:\/\//.test(String(baseUrl || ''))) throw new Error('Contractor Ledger URL is not configured');
  if (!apiKey) throw new Error('Contractor Ledger API key is not configured');
  const root = baseUrl.replace(/\/+$/, '');
  async function call(method, path, body) {
    const r = await fetchImpl(root + path, {method, headers: {authorization: 'Bearer ' + apiKey, 'content-type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body)});
    const j = await r.json().catch(() => ({}));
    if (r.status === 404) return null;
    if (!r.ok) { const e = new Error(j?.error?.message || `Ledger HTTP ${r.status}`); e.status = r.status; e.code = j?.error?.code; throw e; }
    return j;
  }
  return {
    get: (col, id) => call('GET', `/api/v1/${col}/${encodeURIComponent(id)}`),
    list: col => call('GET', `/api/v1/${col}`),
    put: (col, id, data, ifVersion, reason) => call('PUT', `/api/v1/${col}/${encodeURIComponent(id)}`, {data, ...(ifVersion ? {ifVersion} : {}), reason})
  };
}

// Push one TC project snapshot. Returns a structured result; never throws for business conflicts.
export async function pushProject(client, snapshot, {now} = {}) {
  const {errors, warnings} = validateSnapshot(snapshot);
  if (errors.length) return {ok: false, errors, warnings, written: [], conflicts: []};
  const pid = ledgerId('project', snapshot.project.id);
  const cur = await client.get('projects', pid);
  const apps = cur ? ((await client.list('payapps'))?.docs || []).filter(d => d.data.projectId === pid && d.data.status !== 'void') : [];
  const billed = new Set();
  // Ledger snapshot lines carry g = completed and stored to date (d + e + f).
  for (const a of apps) if (a.data.locked && a.data.snap?.lines) for (const l of a.data.snap.lines) if (Math.abs(Number(l.g) || 0) > 0) billed.add(l.id);
  const mapped = mapToLedger(snapshot, {existing: cur?.data || null, billedLineIds: billed, now});
  const written = [];
  for (const v of mapped.vendors) {
    const ex = await client.get('vendors', v.id);
    const data = {...(ex?.data || {}), ...Object.fromEntries(Object.entries(v.data).filter(([, val]) => val !== '' && val !== null))};
    const r = await client.put('vendors', v.id, data, ex?.version, 'TotalConnect sync');
    written.push({col: 'vendors', id: v.id, unchanged: !!r.unchanged});
  }
  try {
    const r = await client.put('projects', pid, mapped.project, cur?.version, 'TotalConnect sync');
    written.push({col: 'projects', id: pid, unchanged: !!r.unchanged});
  } catch (e) {
    if (e.status === 409) return {ok: false, errors: ['The ledger project was changed by someone else during the sync. Run the sync again.'], warnings, written, conflicts: mapped.conflicts};
    throw e;
  }
  for (const c of mapped.changeorders) {
    const ex = await client.get('changeorders', c.id);
    if (ex && ex.data.status === 'approved' && c.data.status !== 'approved') { mapped.conflicts.push({type: 'approved_change_order_regressed', id: c.id, message: `Change order ${c.data.num} is approved in the ledger; TotalConnect shows ${c.data.status}. Not changed.`}); continue; }
    try { const r = await client.put('changeorders', c.id, {...(ex?.data || {}), ...c.data}, ex?.version, 'TotalConnect sync'); written.push({col: 'changeorders', id: c.id, unchanged: !!r.unchanged}); }
    catch (e) { if (e.status === 403 || e.status === 409) mapped.conflicts.push({type: 'change_order_refused', id: c.id, message: e.message}); else throw e; }
  }
  return {ok: true, projectId: pid, errors: [], warnings, written, conflicts: mapped.conflicts};
}

// Read-back: certified pay applications only (frozen ledger snapshots). TC shows these values; it does
// not recompute G702 lines, retainage or carry-forward.
export async function readCertifiedPayApps(client, tcProjectId) {
  const pid = ledgerId('project', tcProjectId);
  const docs = (await client.list('payapps'))?.docs || [];
  return docs.filter(d => d.data.projectId === pid && d.data.snap && d.data.locked && d.data.status !== 'void')
    .sort((a, b) => (+a.data.appNo || 0) - (+b.data.appNo || 0))
    .map(d => { const s = d.data.snap; return {ledgerId: d.id, appNo: d.data.appNo, label: d.data.label || null, periodTo: d.data.periodTo || null, status: d.data.status,
      g702: {originalContract: s.line1, netChangeOrders: s.line2, contractSumToDate: s.line3, completedAndStored: s.G ?? s.line4, retainage: s.RET ?? s.line5, earnedLessRetainage: s.line6, previousCertificates: s.line7, currentPaymentDue: s.line8, balanceToFinish: s.line9}, frozenAt: s.frozenAt || null}; });
}

// Carry-forward check TC can run before showing a draft: each certified app's "previous certificates"
// must equal the prior certified app's "earned less retainage".
export function carryForwardIssues(apps) {
  const issues = [];
  for (let i = 1; i < apps.length; i++) {
    const prev = apps[i - 1].g702.earnedLessRetainage, cur = apps[i].g702.previousCertificates;
    if (Math.abs(money(prev) - money(cur)) > 0.005) issues.push({appNo: apps[i].appNo, expected: money(prev), found: money(cur)});
  }
  return issues;
}
