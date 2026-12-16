// Shared identifiers across TotalConnect (TC), Contractor Ledger (CL) and Blackridge Intelligence (BI).
// TC is the system of record for project / company / contact identity. CL and BI keep their own IDs;
// the crosswalk (public.tc_suite_links) records every pairing so imports and backfills are idempotent.
// External IDs written into CL are deterministic, so re-sending the same TC record never duplicates it.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE = /^[A-Za-z0-9_\-.~:@+]{1,200}$/; // CL server's accepted record-id alphabet
export const SYSTEMS = Object.freeze(['contractor_ledger', 'blackridge_intelligence', 'quickbooks']);
export const ENTITIES = Object.freeze(['project', 'company', 'contact', 'sov_line', 'commitment', 'change_order', 'pay_application', 'cost_code']);
const PREFIX = {project: 'tc-', company: 'tc-co-', contact: 'tc-ct-', sov_line: 'tc-sov-', commitment: 'tc-cm-', change_order: 'tc-chg-', pay_application: 'tc-pa-', cost_code: 'tc-cc-'};

export function ledgerId(entity, tcId) {
  if (!PREFIX[entity]) throw new Error('Unknown suite entity: ' + entity);
  const id = String(tcId ?? '').trim();
  if (!id) throw new Error(entity + ' id is required');
  const out = PREFIX[entity] + id;
  if (!SAFE.test(out)) throw new Error('Identifier contains characters the ledger cannot store: ' + id);
  return out;
}
// Projects that started in Blackridge Intelligence were given `bi-<projectId>` in the ledger
// (see blackridge-intelligence docs/TOTALCONNECT-INTEGRATION.md). Recognise both forms.
export function parseLedgerProjectId(id) {
  const s = String(id || '');
  if (s.startsWith('tc-') && !/^tc-(co|ct|sov|cm|chg|pa|cc)-/.test(s)) return {origin: 'totalconnect', id: s.slice(3)};
  if (s.startsWith('bi-') && !s.startsWith('bi-co-')) return {origin: 'blackridge_intelligence', id: s.slice(3)};
  return {origin: 'contractor_ledger', id: s};
}
export const isUuid = v => UUID.test(String(v || ''));
// Stable crosswalk key used for upserts: (entity, tc_id, system).
export const linkKey = (entity, tcId, system) => {
  if (!ENTITIES.includes(entity)) throw new Error('Unknown suite entity: ' + entity);
  if (!SYSTEMS.includes(system)) throw new Error('Unknown suite system: ' + system);
  return `${entity}:${tcId}:${system}`;
};
