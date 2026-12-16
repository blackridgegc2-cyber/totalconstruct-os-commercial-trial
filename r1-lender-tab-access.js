/* Lender selected-tab access (Issue #39 slice 4).
   GC side (Pay Applications): the PM chooses which package sections each project lender may see
   (tc_lender_set_tabs). Lender side (Lender Dashboard): only granted sections are listed
   (tc_lender_tabs, enforced in the database). No grant → nothing is shown. */
(() => {
  'use strict';
  if (window.tcLenderTabs) return;
  const cfg = () => window.__TC_SUPABASE__ || {};
  const root = () => String(cfg().url || '').replace(/\/+$/, '').replace(/\/(rest\/v1|auth\/v1)$/i, '') + '/rest/v1/';
  const token = () => window.tcAuth?.getAccessToken?.() || localStorage.getItem('tc_access_token') || '';
  const el = (t, txt, cls) => { const n = document.createElement(t); if (txt !== undefined) n.textContent = String(txt ?? ''); if (cls) n.className = cls; return n; };
  async function rpc(name, body) { const r = await fetch(root() + 'rpc/' + name, {method: 'POST', headers: {apikey: cfg().key || '', Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json'}, body: JSON.stringify(body)}); const j = await r.json().catch(() => null); if (!r.ok) throw Error(j?.message || 'Request failed'); return j; }
  const lib = () => import('/integrations/suite/lender-tabs.mjs');
  const proj = () => (typeof window.currentProject === 'function' ? window.currentProject() : null);
  const myTabs = async () => { const p = proj(); if (!p?.id) return []; return (await rpc('tc_lender_tabs', {p_project: p.id})) || []; };
  async function setTabs(lenderUserId, tabs) { const p = proj(); if (!p?.id) throw Error('Open a project first.'); return rpc('tc_lender_set_tabs', {p_project: p.id, p_lender: lenderUserId, p_tabs: tabs}); }
  async function renderLender() {
    const host = document.getElementById('lenderportal'); if (!host || document.getElementById('tcLenderTabs')) return;
    const card = el('div', undefined, 'card'); card.id = 'tcLenderTabs'; card.append(el('h3', 'Your approved package sections')); host.append(card);
    try { const {labelsFor} = await lib(); const tabs = labelsFor(await myTabs());
      if (!tabs.length) { card.append(el('p', 'No package sections have been shared with you for this project yet. Contact the project manager.', 'split-note')); return; }
      const ul = el('ul'); for (const t of tabs) ul.append(el('li', t.label)); card.append(ul, el('p', 'Other sections of the package are not shared with lenders.', 'split-note'));
    } catch (e) { card.append(el('p', 'Lender access could not be confirmed: ' + e.message, 'split-note')); }
  }
  async function renderManager() {
    const host = document.getElementById('payapps'); if (!host || document.getElementById('tcLenderGrant') || window.currentUser?.role === 'lender') return;
    const {LENDER_TABS} = await lib(); const card = el('div', undefined, 'card section'); card.id = 'tcLenderGrant';
    card.append(el('h3', 'Lender access to the pay-application package'), el('p', 'Choose which sections the project lender sees. Internal budgets, vendor invoices and costs are never shared.', 'split-note'));
    const who = el('input'); who.placeholder = 'Lender user ID (from Users & access)'; card.append(who);
    const boxes = LENDER_TABS.map(([k, l]) => { const c = el('input'); c.type = 'checkbox'; c.value = k; const lb = el('label', ' ' + l); lb.prepend(c); card.append(lb); return c; });
    const status = el('p', '', 'split-note'); const b = el('button', 'Save lender access', 'btn'); b.type = 'button';
    b.onclick = async () => { try { await setTabs(who.value.trim(), boxes.filter(x => x.checked).map(x => x.value)); status.textContent = 'Lender access saved.'; } catch (e) { status.textContent = e.message; } };
    card.append(b, status); host.append(card);
  }
  const wrap = (name, after) => { const prev = window[name]; if (typeof prev === 'function') window[name] = function () { const r = prev.apply(this, arguments); try { after(...arguments); } catch (e) { console.warn(e); } return r; }; };
  wrap('renderExternalRolePortal', role => { if (role === 'lender') renderLender(); });
  wrap('renderPayapps', () => renderManager());
  window.tcLenderTabs = {myTabs, setTabs, renderLender, renderManager};
})();
