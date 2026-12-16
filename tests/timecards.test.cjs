const test = require('node:test');
const assert = require('node:assert/strict');
const lib = () => import('../integrations/suite/timecards.mjs');
const base = {id: 'e1', employee: 'Joe Carpenter', employeeId: 'emp-1', date: '2026-12-14', projectId: 'p1', costCode: '06 10 00', regular: 8, overtime: 1, status: 'draft'};

test('validation: required fields, positive hours, 24-hour cap', async () => {
  const {validateEntry} = await lib();
  assert.deepEqual(validateEntry(base), []);
  assert.ok(validateEntry({...base, costCode: ''}).length);
  assert.ok(validateEntry({...base, regular: 0, overtime: 0}).some(e => /Enter hours/.test(e)));
  assert.ok(validateEntry({...base, regular: 20, overtime: 5}).some(e => /24 hours/.test(e)));
  assert.ok(validateEntry({...base, regular: -1}).length);
});
test('approval chain: foreman submits, PM approves, nobody approves their own, approved is locked', async () => {
  const {transition} = await lib();
  const sub = transition(base, 'submit', {role: 'foreman', user: 'f1'});
  assert.equal(sub.status, 'submitted');
  assert.throws(() => transition(sub, 'approve', {role: 'foreman', user: 'f2'}), /project manager/);
  assert.throws(() => transition({...sub, submittedBy: 'pm1'}, 'approve', {role: 'pm', user: 'pm1'}), /own timecard/);
  const ok = transition(sub, 'approve', {role: 'pm', user: 'pm1'});
  assert.equal(ok.status, 'approved');
  assert.throws(() => transition(ok, 'edit', {role: 'admin'}), /locked/);
  assert.throws(() => transition(sub, 'reject', {role: 'pm', user: 'pm1'}), /reason/);
  const back = transition(sub, 'reject', {role: 'pm', user: 'pm1', reason: 'Wrong cost code'});
  assert.equal(transition(back, 'submit', {role: 'foreman', user: 'f1'}).status, 'submitted');
});
test('duplicate-entry guard: more than 24h per employee per day across projects', async () => {
  const {dailyOverlaps} = await lib();
  assert.deepEqual(dailyOverlaps([base, {...base, id: 'e2', projectId: 'p2', regular: 10}]), []);
  assert.equal(dailyOverlaps([base, {...base, id: 'e2', projectId: 'p2', regular: 16}])[0].hours, 26);
});
test('pay-period export: approved only, grouped by employee and project/cost code, exported once', async () => {
  const {exportBatch} = await lib();
  const entries = [
    {...base, status: 'approved'}, {...base, id: 'e2', date: '2026-12-15', status: 'approved', regular: 6, overtime: 0},
    {...base, id: 'e3', date: '2026-12-15', costCode: '03 30 00', status: 'approved', regular: 2, overtime: 0},
    {...base, id: 'e4', status: 'submitted'}, {...base, id: 'e5', date: '2026-12-20', status: 'approved'}
  ];
  const {batch, entries: after} = exportBatch(entries, {from: '2026-12-14', to: '2026-12-19', batchId: 'b1', now: 't'});
  assert.deepEqual(batch.entryIds, ['e1', 'e2', 'e3']);
  assert.equal(batch.pendingApproval, 1);
  assert.deepEqual(batch.checks[0].hours, {reg: 16, ot: 1});
  assert.deepEqual(batch.checks[0].alloc, [{projectId: 'tc-p1', costCode: '06 10 00', hours: 15}, {projectId: 'tc-p1', costCode: '03 30 00', hours: 2}]);
  assert.equal(after.filter(e => e.status === 'exported').length, 3);
  const again = exportBatch(after, {from: '2026-12-14', to: '2026-12-19', batchId: 'b2'});
  assert.equal(again.batch.entryIds.length, 0, 'never exported twice');
  assert.throws(() => exportBatch(entries, {from: '2026-12-20', to: '2026-12-14', batchId: 'x'}), /pay period/);
});
test('UI modules are injected and timecards are cloud-synced per project', () => {
  const fs = require('node:fs');
  const app = fs.readFileSync('api/app.js', 'utf8');
  assert.ok(app.includes("'r1-suite-ledger-sync.js'") && app.includes("'r1-timecards.js'"));
  assert.ok(fs.readFileSync('r1-cloud.js', 'utf8').includes("'timecards'"));
  assert.ok(!fs.readFileSync('r1-suite-ledger-sync.js', 'utf8').includes('CONTRACTOR_LEDGER_API_KEY'), 'ledger key never in browser code');
});
