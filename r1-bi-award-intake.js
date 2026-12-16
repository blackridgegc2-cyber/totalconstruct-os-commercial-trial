/* Blackridge Intelligence award → New Project (Issue #39, slice 2).
   In Add New Project → "Scan with AI", attach the award file exported from Blackridge Intelligence
   (kind "blackridge-intelligence.award"). It is read locally by integrations/suite/bi-handoff.mjs:
   only fields BI actually holds are filled, each with its BI source; contract sum, retainage, dates
   and terms stay empty for the executed contract. Other files still go to the AI intake service. */
(() => {
  'use strict';
  if (window.tcBiAwardIntake) return;
  let real = window.tcAiProjectIntake || null;
  async function readAward(files) {
    for (const f of files || []) {
      if (!/\.json$/i.test(f?.name || '')) continue;
      try { const j = JSON.parse(await f.text()); if (j && j.kind === 'blackridge-intelligence.award') return j; } catch (e) { /* not an award file */ }
    }
    return null;
  }
  const proxy = {
    async analyze(files) {
      const award = await readAward(files);
      const rest = (files || []).filter(f => !/\.json$/i.test(f?.name || ''));
      let base = {data: {}, sources: {}};
      if (rest.length && real?.analyze) { const out = await real.analyze(rest); base = {data: out?.data || out || {}, sources: out?.sources || {}}; }
      if (!award) { if (!real?.analyze) throw Error('AI intake service is not connected'); return base; }
      const {intakeFromBI} = await import('/integrations/suite/bi-handoff.mjs');
      const r = intakeFromBI(award);
      if (!r.ok) throw Error(r.errors.join('; '));
      const data = {...base.data}, sources = {...base.sources};
      // Contract documents win over the lead record when both supply a value.
      for (const [k, v] of Object.entries(r.draft)) if (v && !data[k]) { data[k] = v; sources[k] = `Blackridge Intelligence ${r.sources[k]?.record || ''} (lead record — confirm against the contract)`; }
      data.biAward = {projectId: award.project?.id, opportunityId: award.opportunity?.id || null, contacts: r.contacts, references: r.references, links: r.links};
      if (r.references.reportedProjectValue != null) sources.contractValue = (sources.contractValue ? sources.contractValue + ' · ' : '') + 'BI reported project value ' + r.references.reportedProjectValue.toLocaleString('en-US', {style: 'currency', currency: 'USD'}) + ' is a reference only, not the contract sum';
      return {data, sources};
    }
  };
  try {
    Object.defineProperty(window, 'tcAiProjectIntake', {configurable: true, get: () => proxy, set: v => { if (v !== proxy) real = v; }});
  } catch (e) { window.tcAiProjectIntake = proxy; }
  window.tcBiAwardIntake = {readAward, analyze: proxy.analyze};
})();
