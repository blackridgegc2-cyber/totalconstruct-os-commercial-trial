/* Crew timecards with foreman → PM approval and a pay-period export for Contractor Ledger payroll
   (Issue #39). Rules live in /integrations/suite/timecards.mjs. Entries are project-scoped
   (state.timecards, synced by r1-cloud.js). Approved entries are locked; corrections are new entries.
   When migration 20261216130000 is deployed, writes go through tc_timecard_action and the database
   enforces the approval chain and lock; until then the same rules are enforced in the app. */
(() => {
  'use strict';
  if (window.tcTimecards) return;
  const el = (t, txt, cls) => { const n = document.createElement(t); if (txt !== undefined) n.textContent = String(txt ?? ''); if (cls) n.className = cls; return n; };
  const lib = () => import('/integrations/suite/timecards.mjs');
  const st = () => { const s = window.state || {}; if (!Array.isArray(s.timecards)) s.timecards = []; return s; };
  const me = () => ({role: String(window.currentUser?.role || ''), user: String(window.currentUser?.id || window.currentUser?.name || '')});
  const proj = () => (typeof window.currentProject === 'function' ? window.currentProject() : null);
  const save = msg => { try { window.save?.(msg, 'Timecards'); } catch (e) { console.warn(e); } };
  const id = () => globalThis.crypto?.randomUUID?.() || 'tc-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  // Database-enforced path (migration 20261216130000): when the tc_timecard_action RPC is deployed, every
  // write goes through it and the approval lock is enforced by the server. Otherwise the app-side rules apply.
  const cfg = () => window.__TC_SUPABASE__ || {};
  const root = () => String(cfg().url || '').replace(/\/+$/, '').replace(/\/(rest\/v1|auth\/v1)$/i, '') + '/rest/v1/';
  const tok = () => window.tcAuth?.getAccessToken?.() || localStorage.getItem('tc_access_token') || '';
  let cloudState = 'unknown'; // unknown | on | off
  async function cloud(action, entryId, data = {}) {
    if (cloudState === 'off' || !cfg().url || !tok()) return null;
    const r = await fetch(root() + 'rpc/tc_timecard_action', {method: 'POST', headers: {apikey: cfg().key || '', Authorization: 'Bearer ' + tok(), 'Content-Type': 'application/json'}, body: JSON.stringify({p_action: action, p_id: entryId || null, p_data: data})});
    const j = await r.json().catch(() => null);
    if (r.status === 404 || j?.code === 'PGRST202') { cloudState = 'off'; return null; }
    if (!r.ok) throw Error(j?.message || 'Timecard request failed');
    cloudState = 'on'; return j;
  }
  const fromRow = r => ({id: r.id, projectId: r.project_id, employee: r.employee_name, employeeId: r.employee_ref, date: String(r.work_date).slice(0, 10), costCode: r.cost_code, regular: Number(r.regular_hours), overtime: Number(r.overtime_hours), notes: r.notes || '', status: r.status, submittedBy: r.submitted_by, approvedBy: r.approved_by, rejectReason: r.reject_reason, exportBatch: r.export_batch, server: true});
  const upsertLocal = e => { const s = st(); const i = s.timecards.findIndex(x => x.id === e.id); if (i < 0) s.timecards.push(e); else s.timecards[i] = e; save('Timecard ' + e.status); return e; };
  async function act(entryId, action, reason) {
    { const cur = st().timecards.find(e => e.id === entryId); if (cur?.server) { const row = await cloud(action, entryId, {reason}); if (row) return upsertLocal(fromRow(row)); } }
    const {transition, dailyOverlaps} = await lib(); const s = st(); const i = s.timecards.findIndex(e => e.id === entryId);
    if (i < 0) throw Error('Timecard not found');
    const next = transition(s.timecards[i], action, {...me(), reason});
    const trial = s.timecards.map((e, k) => k === i ? next : e);
    if (action === 'submit' && dailyOverlaps(trial).some(o => o.employee === String(next.employee).toLowerCase() && o.date === next.date)) throw Error('This employee would have more than 24 hours on ' + next.date + '. Check for a duplicate entry.');
    s.timecards[i] = next; save('Timecard ' + action); return next;
  }
  async function add(form) {
    const {validateEntry} = await lib(); const p = proj(); if (!p?.id) throw Error('Open a project first.');
    const e = {id: id(), projectId: p.id, project: p.name, employee: form.employee, employeeId: form.employeeId || null, date: form.date, costCode: form.costCode, regular: Number(form.regular || 0), overtime: Number(form.overtime || 0), notes: form.notes || '', status: 'draft', createdBy: me().user, createdAt: new Date().toISOString()};
    const errs = validateEntry(e); if (errs.length) throw Error(errs.join('; '));
    const row = await cloud('create', null, {project_id: e.projectId, employee_name: e.employee, employee_ref: e.employeeId, work_date: e.date, cost_code: e.costCode, regular_hours: e.regular, overtime_hours: e.overtime, notes: e.notes, client_request_id: e.id});
    if (row) return upsertLocal(fromRow(row));
    st().timecards.push(e); save('Timecard added'); return e;
  }
  async function exportPeriod(from, to) {
    const {exportBatch} = await lib(); const p = proj(); const s = st();
    const mine = s.timecards.filter(e => String(e.projectId) === String(p?.id));
    const batchId = id(); let failed = 0;
    // Server-held timecards are marked exported first; any that the server refuses are left out of this batch
    // (they stay approved and go in the next export), so hours are never lost or paid twice.
    const pool = [];
    for (const e of mine) { if (!(e.server && e.status === 'approved' && e.date >= from && e.date <= to && !e.exportBatch)) { pool.push(e); continue; } try { const row = await cloud('export', e.id, {batch_id: batchId}); if (row) pool.push({...e, status: 'approved', exportBatch: null}); else { failed++; pool.push({...e, status: 'held'}); } } catch (x) { failed++; pool.push({...e, status: 'held'}); } }
    const {batch, entries: out} = exportBatch(pool, {from, to, batchId});
    const entries = out.map(e => e.status === 'held' ? {...e, status: 'approved'} : e);
    if (failed) batch.serverRefused = failed;
    if (!batch.entryIds.length) throw Error('No approved, unexported timecards in that period.' + (batch.pendingApproval ? ` ${batch.pendingApproval} still awaiting approval.` : ''));
    const keep = s.timecards.filter(e => String(e.projectId) !== String(p.id)); s.timecards = [...keep, ...entries]; save('Timecards exported');
    const blob = new Blob([JSON.stringify(batch, null, 2)], {type: 'application/json'}); const a = el('a'); a.href = URL.createObjectURL(blob); a.download = `timecards-${p.name.replace(/[^\w-]+/g, '_')}-${from}-to-${to}.json`; document.body.append(a); a.click(); a.remove();
    return batch;
  }
  function render() {
    const host = document.getElementById('timesheets'); if (!host || document.getElementById('tcTimecards')) return;
    const p = proj(); const card = el('div', undefined, 'card section'); card.id = 'tcTimecards';
    card.append(el('h3', 'Crew timecards' + (p ? ' — ' + p.name : '')), el('p', 'Foreman enters and submits; the PM approves. Approved hours export by pay period to Contractor Ledger payroll (by project and cost code). Approved timecards are locked.', 'split-note'));
    const status = el('p', '', 'split-note');
    const f = el('div'); const inputs = {};
    for (const [k, label, type] of [['employee', 'Employee', 'text'], ['date', 'Date', 'date'], ['costCode', 'Cost code', 'text'], ['regular', 'Regular hrs', 'number'], ['overtime', 'OT hrs', 'number'], ['notes', 'Notes', 'text']]) { const l = el('label', label + ' '); const i = el('input'); i.type = type; if (type === 'number') { i.min = '0'; i.step = '0.25'; } inputs[k] = i; l.append(i); f.append(l); }
    inputs.date.value = new Date().toISOString().slice(0, 10);
    const addBtn = el('button', 'Add timecard', 'btn'); addBtn.type = 'button';
    addBtn.onclick = async () => { try { await add(Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]))); status.textContent = 'Saved as draft.'; draw(); } catch (e) { status.textContent = e.message; } };
    f.append(addBtn);
    const list = el('div');
    const period = el('div'); const from = el('input'), to = el('input'); from.type = to.type = 'date'; const ex = el('button', 'Export approved hours for payroll', 'btn'); ex.type = 'button';
    ex.onclick = async () => { try { const b = await exportPeriod(from.value, to.value); status.textContent = `Exported ${b.entryIds.length} timecards for ${b.checks.length} employees.`; draw(); } catch (e) { status.textContent = e.message; } };
    period.append(el('span', 'Pay period '), from, el('span', ' to '), to, ex);
    function draw() {
      list.replaceChildren(); const rows = st().timecards.filter(e => p && String(e.projectId) === String(p.id)).sort((a, b) => b.date.localeCompare(a.date));
      const t = el('table'); const h = el('tr'); for (const c of ['Date', 'Employee', 'Cost code', 'Reg', 'OT', 'Status', '']) h.append(el('th', c)); t.append(h);
      for (const e of rows) {
        const tr = el('tr'); for (const v of [e.date, e.employee, e.costCode, e.regular, e.overtime, e.status + (e.rejectReason ? ' — ' + e.rejectReason : '')]) tr.append(el('td', v));
        const td = el('td');
        const btn = (label, action) => { const b = el('button', label, 'btn'); b.type = 'button'; b.onclick = async () => { try { const reason = action === 'reject' ? window.prompt('Reason for returning this timecard') : ''; if (action === 'reject' && !reason) return; await act(e.id, action, reason); draw(); } catch (x) { status.textContent = x.message; } }; td.append(b); };
        if (['draft', 'rejected'].includes(e.status)) btn('Submit', 'submit');
        if (e.status === 'submitted') { btn('Approve', 'approve'); btn('Return', 'reject'); }
        tr.append(td); t.append(tr);
      }
      list.append(rows.length ? t : el('p', 'No timecards for this project yet.', 'split-note'));
    }
    card.append(f, status, list, period); host.append(card); draw();
  }
  const prev = window.renderTime;
  if (typeof prev === 'function') window.renderTime = function () { const r = prev.apply(this, arguments); render(); return r; };
  window.tcTimecards = {add, act, exportPeriod, render};
})();
