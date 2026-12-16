// Numbered ASI (Architect's Supplemental Instruction) and SK (sketch) log per project (Issue #39).
// Numbers are assigned once and never reused: ASI-001, ASI-002 …; SK-001 … A voided entry keeps its
// number. Each entry records the sheets and revisions it affects, its status, and whether it has cost or
// time impact (which requires a linked change order before it can be marked incorporated).
export const TYPES = Object.freeze(['ASI', 'SK']);
export const STATUSES = Object.freeze(['issued', 'acknowledged', 'priced', 'incorporated', 'void']);
const NEXT = {issued: ['acknowledged', 'priced', 'incorporated', 'void'], acknowledged: ['priced', 'incorporated', 'void'], priced: ['incorporated', 'void'], incorporated: [], void: []};
const text = v => (v == null ? '' : String(v).trim());

export function nextNumber(log, type) {
  if (!TYPES.includes(type)) throw new Error('Type must be ASI or SK');
  const used = log.filter(e => e.type === type).map(e => Number(String(e.number).split('-')[1]) || 0);
  return `${type}-${String((used.length ? Math.max(...used) : 0) + 1).padStart(3, '0')}`;
}

export function createEntry(log, input, {user, now = new Date().toISOString(), id} = {}) {
  const type = text(input.type).toUpperCase();
  const errs = [];
  if (!TYPES.includes(type)) errs.push('Type must be ASI or SK');
  if (!text(input.projectId)) errs.push('Project is required');
  if (!text(input.title)) errs.push('Title is required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text(input.issuedDate))) errs.push('Issued date must be YYYY-MM-DD');
  const sheets = (input.sheets || []).map(s => ({sheet: text(s.sheet).toUpperCase(), revision: text(s.revision)})).filter(s => s.sheet);
  if (!sheets.length) errs.push('List at least one affected sheet');
  if (errs.length) throw new Error(errs.join('; '));
  const projectLog = log.filter(e => e.projectId === input.projectId);
  if (input.externalRef && projectLog.some(e => e.type === type && text(e.externalRef) && text(e.externalRef) === text(input.externalRef))) throw new Error(`${type} with reference ${input.externalRef} is already logged`);
  return {id: id || `${type}-${Date.now().toString(36)}`, projectId: input.projectId, type, number: nextNumber(projectLog, type), title: text(input.title), issuedBy: text(input.issuedBy), issuedDate: text(input.issuedDate), externalRef: text(input.externalRef), sheets, costImpact: !!input.costImpact, timeImpact: !!input.timeImpact, changeOrderId: text(input.changeOrderId) || null, status: 'issued', history: [{status: 'issued', at: now, by: user}], createdBy: user, createdAt: now};
}

export function advance(entry, status, {user, now = new Date().toISOString(), changeOrderId, reason = ''} = {}) {
  if (!NEXT[entry.status]?.includes(status)) throw new Error(`Cannot change ${entry.number} from ${entry.status} to ${status}`);
  const co = text(changeOrderId) || entry.changeOrderId;
  if (status === 'incorporated' && (entry.costImpact || entry.timeImpact) && !co) throw new Error(`${entry.number} has cost or time impact — link the approved change order before marking it incorporated`);
  if (status === 'void' && !text(reason)) throw new Error('Give a reason for voiding');
  return {...entry, status, changeOrderId: co || null, history: [...(entry.history || []), {status, at: now, by: user, reason: text(reason) || undefined}]};
}

// Which log entries touch a sheet (for the drawing workspace): latest first.
export const entriesForSheet = (log, sheet) => log.filter(e => e.status !== 'void' && e.sheets.some(s => s.sheet === text(sheet).toUpperCase())).sort((a, b) => b.issuedDate.localeCompare(a.issuedDate));
