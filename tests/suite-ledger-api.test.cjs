// /api/suite-ledger-sync handler with an in-memory database (RPCs) and in-memory ledger behind fetch.
const test = require('node:test');
const assert = require('node:assert/strict');
const {handler} = require('../api/suite-ledger-sync.js');
const P = 'c0ffee00-0000-4000-8000-000000000001', KEY = '9e000000-0000-4000-8000-000000000009';
const snapshot = {project: {id: P, name: 'Orchard (synthetic)', contractValue: 1000}, sov: [{id: 'l1', itemNo: '1', description: 'Work', scheduledValue: 1000, costCode: '01 10 00'}], commitments: [{id: 'cm1', vendor: {id: 'v1', name: 'Fixture Sub'}, costCode: '01 10 00', amount: 500}], changeOrders: []};
function world({manager = true} = {}) {
  const runs = new Map(), ledger = new Map(); const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url); const b = init.body ? JSON.parse(init.body) : null; calls.push(u.pathname);
    if (u.host === 'db.test') {
      if (!manager) return new Response(JSON.stringify({code: '42501', message: 'Only company administrators or executives can sync with the ledger'}), {status: 403});
      if (u.pathname.endsWith('/tc_suite_begin_sync')) { let r = [...runs.values()].find(x => x.idempotency_key === b.p_idempotency); if (!r) { r = {id: 'run-' + (runs.size + 1), idempotency_key: b.p_idempotency, status: 'running'}; runs.set(r.id, r); } return Response.json(r); }
      if (u.pathname.endsWith('/tc_suite_finish_sync')) { const r = runs.get(b.p_run); if (r.status === 'running') Object.assign(r, {status: b.p_status, result: b.p_result, links: b.p_links}); return Response.json(r); }
    }
    if (u.host === 'ledger.test') {
      const m = u.pathname.match(/^\/api\/v1\/([a-z]+)(?:\/(.+))?$/); const col = m[1], id = m[2] && decodeURIComponent(m[2]);
      if (init.method === 'GET' && !id) return Response.json({docs: [...ledger.entries()].filter(([k]) => k.startsWith(col + '/')).map(([k, v]) => ({id: k.split('/')[1], ...v}))});
      if (init.method === 'GET') { const d = ledger.get(col + '/' + id); return d ? Response.json({id, ...d}) : new Response('{}', {status: 404}); }
      if (init.method === 'PUT') { const cur = ledger.get(col + '/' + id); if (b.ifVersion && cur && cur.version !== b.ifVersion) return new Response('{"error":{"code":"conflict"}}', {status: 409}); const version = (cur?.version || 0) + 1; ledger.set(col + '/' + id, {data: b.data, version}); return Response.json({version}); }
    }
    throw new Error('unexpected fetch ' + url);
  };
  return {fetch, runs, ledger, calls};
}
const res = () => { const r = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, end(s) { this.body = JSON.parse(s); return this; }}; return r; };
const req = (b, auth = 'Bearer user-token') => ({method: 'POST', headers: {authorization: auth}, body: b});
const user = async () => ({id: 'u1'});
test.beforeEach(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'; process.env.CONTRACTOR_LEDGER_URL = 'https://ledger.test'; process.env.CONTRACTOR_LEDGER_API_KEY = 'clk_test'; });

test('unauthenticated → 401; ledger not configured → 503 and nothing sent', async () => {
  const w = world();
  let r = res(); await handler(req({}), r, {fetch: w.fetch, authenticate: async () => null}); assert.equal(r.code, 401);
  delete process.env.CONTRACTOR_LEDGER_API_KEY;
  r = res(); await handler(req({project_id: P, idempotency_key: KEY, snapshot}), r, {fetch: w.fetch, authenticate: user});
  assert.equal(r.code, 503); assert.equal(r.body.configuration_required, true); assert.equal(w.calls.length, 0);
});
test('non-manager is refused by the database before anything reaches the ledger', async () => {
  const w = world({manager: false}); const r = res();
  await handler(req({project_id: P, idempotency_key: KEY, snapshot}), r, {fetch: w.fetch, authenticate: user});
  assert.equal(r.code, 403); assert.ok(!w.calls.some(p => p.startsWith('/api/v1')));
});
test('snapshot for a different project is rejected', async () => {
  const w = world(); const r = res();
  await handler(req({project_id: P, idempotency_key: KEY, snapshot: {...snapshot, project: {id: 'other', name: 'x'}}}), r, {fetch: w.fetch, authenticate: user});
  assert.equal(r.code, 400);
});
test('manager sync writes the ledger, records links, and a retried request with the same key is a replay', async () => {
  const w = world(); let r = res();
  await handler(req({project_id: P, idempotency_key: KEY, snapshot}), r, {fetch: w.fetch, authenticate: user});
  assert.equal(r.code, 200, JSON.stringify(r.body)); assert.equal(r.body.run.status, 'succeeded');
  assert.ok(w.ledger.has('projects/tc-' + P) && w.ledger.has('vendors/tc-co-v1'));
  assert.deepEqual(w.runs.get('run-1').links.map(l => l.externalId), ['tc-' + P, 'tc-co-v1']);
  const writes = w.calls.filter(p => p.startsWith('/api/v1')).length;
  r = res(); await handler(req({project_id: P, idempotency_key: KEY, snapshot}), r, {fetch: w.fetch, authenticate: user});
  assert.equal(r.body.replay, true); assert.equal(w.calls.filter(p => p.startsWith('/api/v1')).length, writes, 'replay sends nothing to the ledger');
});
