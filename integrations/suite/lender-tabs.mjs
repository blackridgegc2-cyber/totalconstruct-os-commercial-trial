// Lender selected-tab access (Issue #39 slice 4). The database (tc_lender_tabs) decides which package
// sections a lender may see; this module only presents and filters with that answer. Anything not
// granted — including every internal section — is withheld. Unknown sections are always withheld.
export const LENDER_TABS = Object.freeze([
  ['g702', 'Application for payment (G702)'], ['g703', 'Continuation sheet (G703)'], ['change_orders', 'Approved change orders'],
  ['lien_waivers', 'Lien waivers'], ['photos', 'Progress photos'], ['schedule', 'Schedule'], ['stored_materials', 'Stored materials'], ['inspection_reports', 'Inspection reports']
]);
const KNOWN = new Set(LENDER_TABS.map(t => t[0]));
export function filterPackage(sections = [], granted = []) {
  const g = new Set((granted || []).filter(t => KNOWN.has(t)));
  return {visible: sections.filter(s => g.has(s.tab)), withheld: sections.filter(s => !g.has(s.tab)).length};
}
export const labelsFor = granted => LENDER_TABS.filter(([k]) => (granted || []).includes(k)).map(([k, l]) => ({tab: k, label: l}));
