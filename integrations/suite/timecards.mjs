// Field timecards (Issue #39: "daily field logs/timecards"). TotalConnect captures crew hours by
// project and cost code with a foreman → PM approval chain; Contractor Ledger remains the payroll
// engine (withholding, burden, posting). This module holds the rules; r1-timecards.js is the UI.
export const STATUSES = Object.freeze(['draft', 'submitted', 'approved', 'rejected', 'exported']);
const MANAGERS = new Set(['admin', 'executive', 'pm', 'apm', 'project manager', 'manager']);
const SUBMITTERS = new Set([...MANAGERS, 'superintendent', 'foreman', 'field', 'employee']);
const round2 = n => Math.round(n * 100) / 100;
const text = v => (v == null ? '' : String(v).trim());

export function validateEntry(e = {}) {
  const errs = [];
  if (!text(e.employee)) errs.push('Employee is required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text(e.date))) errs.push('Date must be YYYY-MM-DD');
  if (!text(e.projectId)) errs.push('Project is required');
  if (!text(e.costCode)) errs.push('Cost code is required');
  const reg = Number(e.regular), ot = Number(e.overtime || 0);
  if (!Number.isFinite(reg) || reg < 0 || !Number.isFinite(ot) || ot < 0) errs.push('Hours must be zero or more');
  else if (reg + ot <= 0) errs.push('Enter hours worked');
  else if (reg + ot > 24) errs.push('More than 24 hours in one day');
  return errs;
}

// Daily total per employee across all projects must not exceed 24h (catches duplicate entry).
export function dailyOverlaps(entries) {
  const t = new Map();
  for (const e of entries) if (e.status !== 'rejected') { const k = text(e.employee).toLowerCase() + '|' + e.date; t.set(k, (t.get(k) || 0) + Number(e.regular || 0) + Number(e.overtime || 0)); }
  return [...t.entries()].filter(([, h]) => h > 24).map(([k, hours]) => ({employee: k.split('|')[0], date: k.split('|')[1], hours}));
}

// State transitions. Approved and exported entries are locked: corrections are a new entry.
export function transition(entry, action, {role, user, now = new Date().toISOString(), reason = ''} = {}) {
  const r = text(role).toLowerCase();
  const s = entry.status || 'draft';
  const fail = m => { throw new Error(m); };
  if (action === 'submit') { if (!SUBMITTERS.has(r)) fail('Your role cannot submit timecards'); if (!['draft', 'rejected'].includes(s)) fail('Only draft or returned timecards can be submitted'); const errs = validateEntry(entry); if (errs.length) fail(errs.join('; ')); return {...entry, status: 'submitted', submittedBy: user, submittedAt: now}; }
  if (action === 'approve') { if (!MANAGERS.has(r)) fail('Only a project manager or administrator can approve timecards'); if (s !== 'submitted') fail('Only submitted timecards can be approved'); if (entry.submittedBy && entry.submittedBy === user && r !== 'admin') fail('You cannot approve your own timecard'); return {...entry, status: 'approved', approvedBy: user, approvedAt: now}; }
  if (action === 'reject') { if (!MANAGERS.has(r)) fail('Only a project manager or administrator can return timecards'); if (s !== 'submitted') fail('Only submitted timecards can be returned'); if (!text(reason)) fail('Give a reason for returning the timecard'); return {...entry, status: 'rejected', rejectedBy: user, rejectedAt: now, rejectReason: text(reason)}; }
  if (action === 'edit') { if (['approved', 'exported'].includes(s)) fail('Approved timecards are locked. Enter a correcting timecard instead.'); return entry; }
  return fail('Unknown action');
}

// Export approved hours for one pay period as a Contractor Ledger payroll allocation batch.
// The ledger's payroll run uses checks[].alloc [{projectId, costCode, hours}] per employee.
// Each entry is exported once (status → exported, batch id recorded).
export function exportBatch(entries, {from, to, batchId, ledgerProjectId = id => 'tc-' + id, now = new Date().toISOString()}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new Error('Choose a valid pay period');
  if (!text(batchId)) throw new Error('Batch id required');
  const pick = entries.filter(e => e.status === 'approved' && e.date >= from && e.date <= to && !e.exportBatch);
  const pending = entries.filter(e => e.status === 'submitted' && e.date >= from && e.date <= to).length;
  const by = new Map();
  for (const e of pick) {
    const k = text(e.employeeId || e.employee);
    const emp = by.get(k) || {employee: text(e.employee), employeeId: text(e.employeeId) || null, hours: {reg: 0, ot: 0}, alloc: []};
    emp.hours.reg = round2(emp.hours.reg + Number(e.regular || 0)); emp.hours.ot = round2(emp.hours.ot + Number(e.overtime || 0));
    const a = emp.alloc.find(x => x.projectId === ledgerProjectId(e.projectId) && x.costCode === e.costCode);
    const h = Number(e.regular || 0) + Number(e.overtime || 0);
    if (a) a.hours = round2(a.hours + h); else emp.alloc.push({projectId: ledgerProjectId(e.projectId), costCode: text(e.costCode), hours: round2(h)});
    by.set(k, emp);
  }
  const batch = {kind: 'totalconnect.timecards', contractVersion: '1.0', batchId, periodStart: from, periodEnd: to, createdAt: now, entryIds: pick.map(e => e.id), checks: [...by.values()], pendingApproval: pending};
  const updated = entries.map(e => pick.includes(e) ? {...e, status: 'exported', exportBatch: batchId, exportedAt: now} : e);
  return {batch, entries: updated};
}
