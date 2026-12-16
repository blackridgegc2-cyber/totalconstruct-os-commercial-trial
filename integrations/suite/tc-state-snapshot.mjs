// Builds the integration snapshot (ledger-sync.mjs contract) from TotalConnect's saved project state.
// Pure function: the browser passes currentProject(), the project-scoped collections and the latest
// owner pay-application draft rows. Only records that belong to the project are used, and only
// approved change orders / executed commitments are sent to the ledger.
const text = v => (v == null ? '' : String(v).trim());
const num = v => { const n = Number(String(v ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(n) ? n : 0; };
const slug = v => text(v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const belongs = (r, p) => r && (r.projectId ? String(r.projectId) === String(p.id) : text(r.project) === text(p.name));

export function snapshotFromTcState({project, state = {}, sovRows = null} = {}) {
  if (!project?.id) throw new Error('Open a project first.');
  const p = project;
  const rows = Array.isArray(sovRows) ? sovRows : [];
  const sov = rows.filter(r => text(r.section).toLowerCase() !== 'header').map((r, i) => {
    const item = text(r.item || r.itemNo) || String(i + 1);
    return {id: text(r.id) || 'item-' + slug(item), itemNo: item, description: text(r.description || r.name), scheduledValue: num(r.scheduledValue ?? r.scheduled ?? r.value), costCode: text(r.costCode || r.code), retainage: r.retainagePct ?? ''};
  });
  const budget = (state.costLines || []).filter(l => belongs(l, p) && text(l.code)).map(l => ({costCode: text(l.code), costType: text(l.cls).charAt(0).toUpperCase() || 'S', amount: num(l.budget)}));
  const executed = c => /executed|active|approved|sync/i.test(text(c.status)) && !/void|terminated|draft/i.test(text(c.status));
  const commitments = (state.subcontractCommitments || []).filter(c => belongs(c, p) && executed(c)).map(c => {
    const vendorKey = text(c.subcontractorId || c.subcontractor_id) || 'name-' + slug(c.subcontractor);
    return {id: text(c.id), vendor: {id: vendorKey, name: text(c.subcontractor), kind: 'sub'}, costCode: text(c.costCode), amount: num(c.revisedCommitment ?? c.originalCommitment), scope: text(c.scope || c.trade)};
  });
  const approved = c => /approved|executed/i.test(text(c.ownerStatus || c.status));
  const changeOrders = (state.changeOrders || []).filter(c => belongs(c, p) && approved(c)).map(c => ({
    id: text(c.id) || 'num-' + slug(c.number), number: text(c.number), description: text(c.title || c.description), amount: num(c.amount),
    cost: num(c.subCost) + num(c.gcCost), status: 'Approved', approvedDate: text(c.approvedAt || c.approvedDate).slice(0, 10), sovLineId: c.sovLineId ? text(c.sovLineId) : undefined
  }));
  const contract = p.contract && typeof p.contract === 'object' ? p.contract : {};
  return {
    project: {
      id: text(p.id), company_id: text(p.company_id), job: text(p.job || p.jobNumber), name: text(p.name), address: text(p.address || contract.address),
      status: text(p.status) || 'Active', retainage: p.retainage ?? contract.retainage ?? '', contractValue: p.contractValue ?? contract.contractValue ?? contract.value ?? '',
      contractType: text(p.contractType || contract.contractType), contractDate: text(contract.date || contract.contractDate),
      owner: {name: text(contract.owner || p.owner)}, architect: text(contract.architect || p.architect)
    },
    sov, budget, commitments, changeOrders
  };
}
