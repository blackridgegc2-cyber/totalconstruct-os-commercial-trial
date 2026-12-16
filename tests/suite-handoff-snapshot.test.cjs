const test = require('node:test');
const assert = require('node:assert/strict');
test('BI award → TC intake draft: carries only real fields and verified/published contacts', async () => {
  const {intakeFromBI} = await import('../integrations/suite/bi-handoff.mjs');
  const r = intakeFromBI({project: {id: 'bi-p1', name: 'Kyle Yard Paving', address: '100 Main', city: 'Kyle', state: 'TX', opportunity_id: 'o1', bid_due: '2026-12-17T21:00:00Z'},
    opportunity: {id: 'o1', owner_name: 'Fixture Owner LLC', architect_name: 'Fixture Arch', reported_value: 2500000},
    contacts: [{id: 'c1', name: 'Rep', email: 'Rep@Owner.test', verified: true}, {id: 'c2', email: 'guess@owner.test', email_basis: 'inferred'}, {id: 'c3', email: 'bids@arch.test', email_basis: 'published'}]});
  assert.equal(r.ok, true);
  assert.equal(r.draft.address, '100 Main, Kyle, TX'); assert.equal(r.draft.owner, 'Fixture Owner LLC');
  assert.equal(r.draft.contractValue, '', 'reported value is not a contract sum'); assert.equal(r.references.reportedProjectValue, 2500000);
  assert.deepEqual(r.contacts.map(c => c.email), ['rep@owner.test', 'bids@arch.test']); assert.equal(r.skippedUnverifiedContacts, 1);
  assert.ok(r.missing.includes('retainage') && r.missing.includes('contractValue'));
  assert.ok(r.links.some(l => l.externalId === 'bi-p1'));
  assert.equal(intakeFromBI({project: {}}).ok, false);
});
test('TC state → snapshot: only this project, executed commitments and approved change orders', async () => {
  const {snapshotFromTcState} = await import('../integrations/suite/tc-state-snapshot.mjs');
  const project = {id: 'p1', company_id: 'co', job: 'OA', name: 'Orchard', contractValue: 830814, retainage: 0, contract: {owner: 'Fixture Owner'}};
  const state = {
    costLines: [{projectId: 'p1', code: '01 10 00', cls: 'Subcontract', budget: 1000}, {project: 'Other', code: '02', budget: 5}],
    subcontractCommitments: [{id: 'SCM-1', projectId: 'p1', subcontractor: 'Fixture Civil', costCode: '01 30 00', revisedCommitment: 1200, status: 'Fully Executed — Commitment Pending Sync'}, {id: 'SCM-2', projectId: 'p1', subcontractor: 'Draft Sub', status: 'Draft'}],
    changeOrders: [{id: 'CO-1', projectId: 'p1', number: '1', title: 'Survey', amount: 5000, subCost: 3000, gcCost: 500, ownerStatus: 'Approved'}, {id: 'CO-2', projectId: 'p1', number: '2', amount: 9, status: 'Draft'}]
  };
  const s = snapshotFromTcState({project, state, sovRows: [{item: '1', description: 'Precon', scheduledValue: '38,700'}, {item: '2', description: 'Design', scheduledValue: 792114}]});
  assert.deepEqual(s.sov.map(l => [l.id, l.scheduledValue]), [['item-1', 38700], ['item-2', 792114]]);
  assert.equal(s.budget.length, 1); assert.equal(s.budget[0].costType, 'S');
  assert.deepEqual(s.commitments.map(c => c.vendor.id), ['name-fixture-civil']);
  assert.deepEqual(s.changeOrders.map(c => [c.id, c.cost]), [['CO-1', 3500]]);
  assert.equal(s.project.owner.name, 'Fixture Owner');
  const {validateSnapshot} = await import('../integrations/suite/ledger-sync.mjs');
  assert.deepEqual(validateSnapshot(s).errors, []);
  assert.throws(() => snapshotFromTcState({}), /Open a project/);
});
