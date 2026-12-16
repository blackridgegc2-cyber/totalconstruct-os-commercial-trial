// TotalConnect → Contractor Ledger integration contract.
// Part 1 always runs (pure mapping + in-memory ledger double).
// Part 2 runs against the REAL Contractor Ledger server when CL_DIR points to a checkout of
// blackridgegc2-cyber/contractor-ledger (Node 22.13+). It uses a throwaway data folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {spawn} = require('node:child_process');
const load = () => import('../integrations/suite/ledger-sync.mjs');
const ids = () => import('../integrations/suite/suite-ids.mjs');

const P = 'c0ffee00-0000-4000-8000-000000000001';
function snapshot(over = {}) {
  return {
    project: {id: P, company_id: 'co-1', job: 'OA', name: 'The Orchard Academy (synthetic)', address: '1 Fixture Way, Austin TX', status: 'Active', retainage: 0, contractValue: 830814, contractType: 'Stipulated sum', owner: {name: 'Fixture Owner', email: 'owner@fixture.test'}, lender: {name: 'Fixture Bank'}, architect: 'Fixture Architect'},
    sov: [
      {id: 'l1', itemNo: '1', description: 'Preconstruction services', scheduledValue: 38700, costCode: '01 10 00'},
      {id: 'l2', itemNo: '2', description: 'Design consultants', scheduledValue: 792114, costCode: '01 30 00'}
    ],
    budget: [{costCode: '01 10 00', costType: 'O', amount: 30000}],
    commitments: [{id: 'cm1', vendor: {id: 'v-civil', name: 'Fixture Civil Engineering', is1099: true}, costCode: '01 30 00', amount: 120000, scope: 'Civil design'}],
    changeOrders: [{id: 'co1', number: '1', description: 'Added survey', amount: 5000, cost: 4000, status: 'Approved', approvedDate: '2026-10-01', sovLineId: 'l2'}],
    ...over
  };
}

function memoryLedger() {
  const db = {}; let ver = 0;
  const col = c => (db[c] ||= new Map());
  return {
    db,
    async get(c, id) { const d = col(c).get(id); return d ? {id, data: structuredClone(d.data), version: d.version} : null; },
    async list(c) { return {docs: [...col(c).entries()].map(([id, d]) => ({id, data: structuredClone(d.data), version: d.version}))}; },
    async put(c, id, data, ifVersion) {
      const cur = col(c).get(id);
      if (ifVersion && cur && cur.version !== ifVersion) { const e = new Error('conflict'); e.status = 409; throw e; }
      if (cur && JSON.stringify(cur.data) === JSON.stringify(data)) return {version: cur.version, unchanged: true};
      const version = (cur?.version || 0) + 1; ver++; col(c).set(id, {data: structuredClone(data), version}); return {version};
    }
  };
}

test('ids: deterministic, prefixed, and BI-origin ledger IDs are recognised', async () => {
  const {ledgerId, parseLedgerProjectId, linkKey} = await ids();
  assert.equal(ledgerId('project', P), 'tc-' + P);
  assert.equal(ledgerId('company', 'v1'), 'tc-co-v1');
  assert.throws(() => ledgerId('project', 'bad id/with slash'));
  assert.deepEqual(parseLedgerProjectId('bi-123'), {origin: 'blackridge_intelligence', id: '123'});
  assert.deepEqual(parseLedgerProjectId('tc-' + P), {origin: 'totalconnect', id: P});
  assert.equal(parseLedgerProjectId('tc-co-1').origin, 'contractor_ledger');
  assert.throws(() => linkKey('project', P, 'dropbox'));
});

test('validation never invents contract data; it reports what is missing', async () => {
  const {validateSnapshot} = await load();
  assert.deepEqual(validateSnapshot(snapshot()).errors, []);
  const v = validateSnapshot(snapshot({project: {id: P, name: 'X'}, sov: []}));
  assert.ok(v.warnings.some(w => /Contract sum is not set/.test(w)));
  assert.ok(validateSnapshot(snapshot({sov: [{id: 'a', scheduledValue: 1}, {id: 'a', scheduledValue: 2}]})).errors.some(e => /duplicates/.test(e)));
  assert.ok(validateSnapshot(snapshot({changeOrders: [{id: 'x', sovLineId: 'nope'}]})).errors.some(e => /unknown SOV line/.test(e)));
});

test('mapping preserves ledger-only fields and never drops or silently re-values billed SOV lines', async () => {
  const {mapToLedger} = await load();
  const existing = {name: 'old', agreements: [{id: 'ag1'}], notes: 'ledger note', ownerEmail: 'keep@ledger.test',
    sov: [{id: 'tc-sov-l1', item: '1', scheduled: 38700, payee: 'internal payee'}, {id: 'tc-sov-gone', item: '9', scheduled: 10}, {id: 'manual-line', item: 'M', scheduled: 5}]};
  const s = snapshot(); s.sov[0].scheduledValue = 40000; s.project.owner = {};
  const m = mapToLedger(s, {existing, billedLineIds: new Set(['tc-sov-l1'])});
  assert.deepEqual(m.project.agreements, [{id: 'ag1'}]); assert.equal(m.project.notes, 'ledger note');
  assert.equal(m.project.ownerEmail, 'keep@ledger.test', 'blank TC field does not erase ledger data');
  const l1 = m.project.sov.find(l => l.id === 'tc-sov-l1');
  assert.equal(l1.scheduled, 38700, 'billed line keeps its certified value'); assert.equal(l1.payee, 'internal payee');
  assert.ok(m.conflicts.some(c => c.type === 'billed_line_value_change'));
  assert.ok(m.project.sov.some(l => l.id === 'tc-sov-gone') && m.conflicts.some(c => c.type === 'sov_line_missing_in_tc'));
  assert.ok(m.project.sov.some(l => l.id === 'manual-line'), 'ledger-created line kept without a conflict');
  assert.equal(m.changeorders[0].data.lineId, 'tc-sov-l2'); assert.equal(m.changeorders[0].data.status, 'approved');
});

test('push is idempotent and an approved ledger change order is never regressed by TC', async () => {
  const {pushProject} = await load();
  const L = memoryLedger();
  const first = await pushProject(L, snapshot(), {now: 't1'});
  assert.equal(first.ok, true); assert.ok(first.written.every(w => !w.unchanged));
  const again = await pushProject(L, snapshot(), {now: 't1'});
  assert.ok(again.written.every(w => w.unchanged), 'second push writes nothing new');
  const regress = snapshot(); regress.changeOrders[0].status = 'Pending';
  const r = await pushProject(L, regress, {now: 't2'});
  assert.ok(r.conflicts.some(c => c.type === 'approved_change_order_regressed'));
  assert.equal((await L.get('changeorders', 'tc-chg-co1')).data.status, 'approved');
  const bad = await pushProject(L, snapshot({project: {name: 'no id'}}));
  assert.equal(bad.ok, false);
});

test('carry-forward check flags a certified app whose previous certificates do not match', async () => {
  const {carryForwardIssues} = await load();
  const a = (n, l6, l7) => ({appNo: n, g702: {earnedLessRetainage: l6, previousCertificates: l7}});
  assert.deepEqual(carryForwardIssues([a(1, 45480, 0), a(2, 64224, 45480)]), []);
  assert.equal(carryForwardIssues([a(1, 45480, 0), a(2, 64224, 45000)])[0].expected, 45480);
});

// ---------- Part 2: real Contractor Ledger server ----------
const CL = process.env.CL_DIR;
test('LIVE-LOCAL: push to a real Contractor Ledger server, conflicts, permissions and certified read-back', {skip: !CL && 'set CL_DIR to a contractor-ledger checkout to run'}, async () => {
  const {pushProject, ledgerClient, readCertifiedPayApps, carryForwardIssues} = await load();
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-cl-'));
  const port = 8400 + Math.floor(Math.random() * 400);
  fs.writeFileSync(path.join(T, 'config.json'), JSON.stringify({port, host: '127.0.0.1', dataDir: path.join(T, 'data'), backup: {everyHours: 0, keep: 1}, intake: {enabled: false}, ai: {provider: 'none'}}));
  const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], {cwd: path.join(CL, 'server'), env: {...process.env, CL_CONFIG: path.join(T, 'config.json')}, stdio: 'ignore'});
  const base = `http://127.0.0.1:${port}`, H = {'x-cl': '1', 'content-type': 'application/json'};
  try {
    for (let i = 0; i < 40; i++) { try { await fetch(base + '/login'); break; } catch { await new Promise(r => setTimeout(r, 150)); } }
    assert.equal((await fetch(base + '/api/setup', {method: 'POST', headers: H, body: JSON.stringify({name: 'Admin', email: 'admin@fixture.test', password: 'fixture-pass-123'})})).status, 200);
    const login = await fetch(base + '/api/login', {method: 'POST', headers: H, body: JSON.stringify({email: 'admin@fixture.test', password: 'fixture-pass-123'})});
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const key = (await (await fetch(base + '/api/admin/apikeys', {method: 'POST', headers: {...H, cookie}, body: JSON.stringify({name: 'TotalConnect'})})).json()).key;
    assert.match(key, /^clk_/);
    const client = ledgerClient({baseUrl: base, apiKey: key});
    const r1 = await pushProject(client, snapshot());
    assert.equal(r1.ok, true, JSON.stringify(r1));
    const proj = await client.get('projects', 'tc-' + P);
    assert.equal(proj.data.sov.length, 2); assert.equal(proj.data.source.tcProjectId, P);
    assert.equal((await client.get('vendors', 'tc-co-v-civil')).data.name, 'Fixture Civil Engineering');
    assert.equal((await client.get('changeorders', 'tc-chg-co1')).data.lineId, 'tc-sov-l2');
    const r2 = await pushProject(client, snapshot());
    assert.ok(r2.written.every(w => w.unchanged), 'idempotent against the real server');
    // The integration key cannot write pay applications or journal entries.
    const denied = await fetch(base + '/api/v1/payapps/x', {method: 'PUT', headers: {authorization: 'Bearer ' + key, 'content-type': 'application/json'}, body: JSON.stringify({data: {projectId: 'tc-' + P}})});
    assert.equal(denied.status, 403);
    // A certified pay application created in the ledger (admin session), billing line l2.
    const lines = [{id: 'tc-sov-l1', scheduled: 38700, d: 0, e: 0, f: 0, g: 0}, {id: 'tc-sov-l2', scheduled: 792114, d: 0, e: 45480, f: 0, g: 45480}];
    const mk = (id, appNo, s) => fetch(base + '/api/db/payapps/' + id, {method: 'PUT', headers: {...H, cookie}, body: JSON.stringify({data: {projectId: 'tc-' + P, appNo, status: 'sent', kind: 'aia', locked: true, snap: {...s, lines, frozenAt: 1}}})});
    assert.equal((await mk('pa1', 1, {line1: 792114, line2: 38700, line3: 830814, G: 45480, RET: 0, line6: 45480, line7: 0, line8: 45480, line9: 785334})).status, 200);
    assert.equal((await mk('pa2', 2, {line1: 792114, line2: 38700, line3: 830814, G: 64724, RET: 500, line6: 64224, line7: 45480, line8: 18744, line9: 766590})).status, 200);
    const apps = await readCertifiedPayApps(client, P);
    assert.deepEqual(apps.map(a => a.g702.currentPaymentDue), [45480, 18744]);
    assert.deepEqual(carryForwardIssues(apps), []);
    // TC tries to change the value of a billed line → kept in ledger, reported as a conflict.
    const s = snapshot(); s.sov[1].scheduledValue = 800000;
    const r3 = await pushProject(client, s);
    assert.ok(r3.conflicts.some(c => c.type === 'billed_line_value_change'));
    assert.equal((await client.get('projects', 'tc-' + P)).data.sov.find(l => l.id === 'tc-sov-l2').scheduled, 792114);
    // Concurrent edit: the ledger user edits the project between TC's read and write → TC gets a conflict.
    const cur = await client.get('projects', 'tc-' + P);
    await fetch(base + '/api/db/projects/tc-' + P, {method: 'PUT', headers: {...H, cookie}, body: JSON.stringify({data: {...cur.data, notes: 'edited in ledger'}})});
    await assert.rejects(client.put('projects', 'tc-' + P, {...cur.data, name: 'stale'}, cur.version), e => e.status === 409);
    assert.equal((await client.get('projects', 'tc-' + P)).data.notes, 'edited in ledger');
  } finally { srv.kill(); fs.rmSync(T, {recursive: true, force: true}); }
});
