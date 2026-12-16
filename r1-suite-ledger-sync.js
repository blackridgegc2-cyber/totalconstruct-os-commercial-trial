/* Contractor Ledger link (Issue #39). Adds a panel to Integrations that pushes the open project's setup,
   SOV, budget, executed commitments and approved change orders to Contractor Ledger through
   /api/suite-ledger-sync, then shows the ledger's CERTIFIED pay applications (read-only).
   The server enforces who may sync; the ledger API key never reaches the browser. */
(() => {
  'use strict';
  if (window.tcSuiteLedger) return;
  const el = (t, txt, cls) => { const n = document.createElement(t); if (txt !== undefined) n.textContent = String(txt ?? ''); if (cls) n.className = cls; return n; };
  const money = v => Number(v || 0).toLocaleString('en-US', {style: 'currency', currency: 'USD'});
  const uuid = () => globalThis.crypto?.randomUUID?.();
  let pendingKey = null; // reused if the user retries the same attempt, so it is never sent twice
  function sovRows(p) {
    try { const d = (window.tcOwnerPayApps?.getProjectDrafts?.() || []).filter(x => String(x.projectId || p.id) === String(p.id)); const last = d[d.length - 1]; return Array.isArray(last?.rows) ? last.rows : []; } catch (e) { return []; }
  }
  async function snapshot() {
    const p = typeof window.currentProject === 'function' ? window.currentProject() : null;
    if (!p?.id) throw Error('Open a project first.');
    const {snapshotFromTcState} = await import('/integrations/suite/tc-state-snapshot.mjs');
    return snapshotFromTcState({project: p, state: window.state || {}, sovRows: sovRows(p)});
  }
  async function sync(status, out) {
    const s = await snapshot();
    const token = window.tcAuth?.getAccessToken?.() || localStorage.getItem('tc_access_token');
    if (!token) throw Error('Sign in again to sync.');
    pendingKey = pendingKey || uuid();
    status.textContent = 'Sending to Contractor Ledger…';
    const r = await fetch('/api/suite-ledger-sync', {method: 'POST', headers: {'content-type': 'application/json', authorization: 'Bearer ' + token}, body: JSON.stringify({project_id: s.project.id, idempotency_key: pendingKey, snapshot: s})});
    const j = await r.json().catch(() => ({}));
    if (r.status !== 409 && r.status < 500) pendingKey = null; // a finished attempt (success or refusal) gets a new key next time
    render(out, j);
    status.textContent = r.ok ? (j.conflicts?.length ? 'Synced with items to review.' : 'Synced. The ledger is up to date for this project.') : (j.error || (j.errors || []).join(' ') || 'Sync failed.');
  }
  function render(out, j) {
    out.replaceChildren();
    for (const w of j.warnings || []) out.append(el('p', '⚠ ' + w, 'split-note'));
    for (const c of j.conflicts || []) out.append(el('p', 'Review: ' + c.message, 'split-note'));
    const apps = j.certifiedPayApps || [];
    if (apps.length) {
      const t = el('table'); const h = el('tr'); for (const x of ['App', 'Period', 'Contract to date', 'Completed & stored', 'Retainage', 'Previous', 'Current due']) h.append(el('th', x)); t.append(h);
      for (const a of apps) { const tr = el('tr'); for (const v of [a.label || a.appNo, a.periodTo || '', money(a.g702.contractSumToDate), money(a.g702.completedAndStored), money(a.g702.retainage), money(a.g702.previousCertificates), money(a.g702.currentPaymentDue)]) tr.append(el('td', v)); t.append(tr); }
      out.append(el('h4', 'Certified pay applications (from the ledger, read-only)'), t);
    }
    for (const i of j.carryForwardIssues || []) out.append(el('p', `Carry-forward mismatch on app ${i.appNo}: expected ${money(i.expected)}, found ${money(i.found)}.`, 'split-note'));
  }
  function panel() {
    const card = el('div', undefined, 'card'); card.id = 'tcSuiteLedgerCard';
    card.append(el('h3', 'Contractor Ledger'), el('p', 'Sends this project\'s setup, schedule of values, budget, executed subcontracts and approved change orders. Pay applications, retainage, AP/AR and the general ledger stay in Contractor Ledger; certified pay applications are shown here read-only.', 'split-note'));
    const status = el('p', '', 'split-note'), out = el('div'), b = el('button', 'Sync open project to ledger', 'btn'); b.type = 'button';
    b.onclick = async () => { b.disabled = true; try { await sync(status, out); } catch (e) { status.textContent = e.message; } finally { b.disabled = false; } };
    card.append(b, status, out); return card;
  }
  function attach() { const host = document.getElementById('integrations'); if (host && !document.getElementById('tcSuiteLedgerCard')) host.append(panel()); }
  const prev = window.renderIntegrations;
  if (typeof prev === 'function') window.renderIntegrations = function () { const r = prev.apply(this, arguments); attach(); return r; };
  window.tcSuiteLedger = {snapshot, attach};
  addEventListener('DOMContentLoaded', attach); setTimeout(attach, 900);
})();
