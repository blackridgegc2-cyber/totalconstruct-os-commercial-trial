// Blackridge Intelligence (BI) → TotalConnect project handoff (integration contract v1).
// When a pursued lead is awarded, BI creates its own project (POST /api/projects/from-opportunity).
// This module turns that record into a TotalConnect new-project intake draft and crosswalk links.
// Rules: only fields that BI actually holds are carried; nothing is invented. Contacts are carried only
// when their email is verified or published. A person reviews and saves the draft in TotalConnect; the
// handoff never creates contracts, budgets or financial records.
const text = v => (v == null ? '' : String(v).trim());
const INTAKE_FIELDS = ['name', 'address', 'owner', 'contractValue', 'contractType', 'startDate', 'completionDate', 'retainage', 'paymentTerms', 'architect', 'engineer', 'description'];

export function intakeFromBI({project = {}, opportunity = {}, contacts = []} = {}) {
  const errors = [];
  if (!text(project.id)) errors.push('BI project id is required');
  if (!text(project.name || opportunity.project_name || opportunity.name)) errors.push('Project name is required');
  if (errors.length) return {ok: false, errors};
  const address = [project.address || opportunity.address, project.city || opportunity.city, project.state || opportunity.state].map(text).filter(Boolean).join(', ');
  const draft = Object.fromEntries(INTAKE_FIELDS.map(k => [k, '']));
  Object.assign(draft, {
    name: text(project.name || opportunity.project_name || opportunity.name),
    address,
    owner: text(opportunity.owner_name),
    architect: text(opportunity.architect_name),
    engineer: text(opportunity.engineer_name),
    description: text(opportunity.description)
  });
  // A reported or estimated project value is NOT a contract sum; it is shown as a reference only.
  const references = {};
  if (opportunity.reported_value != null && opportunity.reported_value !== '') references.reportedProjectValue = Number(opportunity.reported_value);
  if (project.bid_due) references.bidDue = project.bid_due;
  const sources = Object.fromEntries(Object.entries(draft).filter(([, v]) => v).map(([k]) => [k, {system: 'blackridge_intelligence', record: k === 'name' || k === 'address' ? 'projects/' + project.id : 'opportunities/' + (opportunity.id || project.opportunity_id || '')}]));
  const carried = contacts.filter(c => c && text(c.email) && (c.verified === true || c.email_basis === 'published'))
    .map(c => ({biContactId: text(c.id), name: text(c.name), email: text(c.email).toLowerCase(), phone: text(c.phone), role: text(c.role_on_project || c.role), basis: c.verified ? 'verified' : 'published'}));
  const skipped = contacts.length - carried.length;
  const links = [{entity: 'project', system: 'blackridge_intelligence', externalId: text(project.id)}];
  if (opportunity.id || project.opportunity_id) links.push({entity: 'project', system: 'blackridge_intelligence', externalId: 'opportunity:' + text(opportunity.id || project.opportunity_id)});
  for (const c of carried) if (c.biContactId) links.push({entity: 'contact', system: 'blackridge_intelligence', externalId: c.biContactId});
  const missing = INTAKE_FIELDS.filter(k => !draft[k]);
  return {ok: true, draft, sources, references, contacts: carried, skippedUnverifiedContacts: skipped, links, missing,
    note: 'Review in TotalConnect New Project. Contract sum, retainage, dates and terms must come from the executed contract.'};
}
