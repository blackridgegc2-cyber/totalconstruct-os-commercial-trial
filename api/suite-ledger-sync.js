'use strict';
// POST /api/suite-ledger-sync  {project_id, idempotency_key, snapshot}
// Pushes one TotalConnect project (setup, SOV, budget, executed commitments, approved change orders)
// to Contractor Ledger and returns the ledger's certified pay applications for display.
// - Caller must be a company admin/executive: enforced in the database by tc_suite_begin_sync,
//   called with the caller's own token (no service-role key is used here).
// - The ledger API key stays on the server (CONTRACTOR_LEDGER_URL / CONTRACTOR_LEDGER_API_KEY).
// - Nothing posts to the general ledger; certified pay applications are read-only to TotalConnect.
const {send, authenticate, body} = require('./_ai-service');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const base = () => String(process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '').replace(/\/(rest\/v1|auth\/v1)$/i, '');
async function rpc(name, args, token, fetchImpl) {
  const r = await fetchImpl(base() + '/rest/v1/rpc/' + name, {method: 'POST', headers: {apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '', Authorization: token, 'Content-Type': 'application/json'}, body: JSON.stringify(args), signal: AbortSignal.timeout(15000)});
  const j = await r.json().catch(() => null);
  if (!r.ok) { const e = Error(j?.message || 'Database request failed'); e.status = j?.code === '42501' ? 403 : j?.code === '55P03' ? 409 : j?.code === 'P0002' ? 404 : 400; throw e; }
  return j;
}
async function handler(req, res, deps = {}) {
  const fetchImpl = deps.fetch || globalThis.fetch;
  try {
    if (req.method !== 'POST') return send(res, 405, {error: 'POST required'});
    const user = await (deps.authenticate || authenticate)(req);
    if (!user) return send(res, 401, {error: 'Sign in again to sync with the ledger.'});
    const b = body(req);
    if (!UUID.test(String(b.project_id || '')) || !UUID.test(String(b.idempotency_key || ''))) return send(res, 400, {error: 'project_id and idempotency_key must be UUIDs'});
    if (!b.snapshot || String(b.snapshot?.project?.id) !== String(b.project_id)) return send(res, 400, {error: 'Snapshot does not match the selected project'});
    if (!process.env.CONTRACTOR_LEDGER_URL || !process.env.CONTRACTOR_LEDGER_API_KEY) return send(res, 503, {error: 'Contractor Ledger connection is not configured on the server. Nothing was sent.', configuration_required: true});
    const token = req.headers.authorization;
    const run = await rpc('tc_suite_begin_sync', {p_project: b.project_id, p_system: 'contractor_ledger', p_direction: 'push', p_idempotency: b.idempotency_key}, token, fetchImpl);
    if (run.status !== 'running') return send(res, 200, {ok: run.status !== 'failed', replay: true, run});
    const sync = await import('../integrations/suite/ledger-sync.mjs');
    const client = sync.ledgerClient({baseUrl: process.env.CONTRACTOR_LEDGER_URL, apiKey: process.env.CONTRACTOR_LEDGER_API_KEY, fetchImpl});
    let result, status, links = [];
    try {
      result = await sync.pushProject(client, b.snapshot);
      status = !result.ok ? 'failed' : result.conflicts.length ? 'conflicts' : 'succeeded';
      if (result.ok) {
        result.certifiedPayApps = await sync.readCertifiedPayApps(client, b.project_id);
        result.carryForwardIssues = sync.carryForwardIssues(result.certifiedPayApps);
        const {ledgerId} = await import('../integrations/suite/suite-ids.mjs');
        links.push({entity: 'project', tcId: b.project_id, system: 'contractor_ledger', externalId: ledgerId('project', b.project_id)});
        for (const c of b.snapshot.commitments || []) links.push({entity: 'company', tcId: c.vendor.id, system: 'contractor_ledger', externalId: ledgerId('company', c.vendor.id)});
        for (const c of b.snapshot.changeOrders || []) links.push({entity: 'change_order', tcId: c.id, system: 'contractor_ledger', externalId: ledgerId('change_order', c.id)});
      }
    } catch (e) { result = {ok: false, errors: ['The ledger could not be reached or refused the request: ' + (e.message || 'error')]}; status = 'failed'; }
    const done = await rpc('tc_suite_finish_sync', {p_run: run.id, p_status: status, p_result: result, p_links: links}, token, fetchImpl);
    return send(res, result.ok ? 200 : 422, {ok: result.ok, run: done, ...result});
  } catch (e) { return send(res, e.status || 500, {error: e.message || 'Ledger sync failed'}); }
}
module.exports = (req, res) => handler(req, res);
module.exports.handler = handler;
