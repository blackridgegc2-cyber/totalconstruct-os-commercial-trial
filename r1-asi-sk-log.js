/* ASI / SK log (Issue #39 slice 3), shown under Drawings. Rules: integrations/suite/asi-sk-log.mjs.
   Entries are project-scoped (state.asiSkLog, synced by r1-cloud.js). */
(() => {
  'use strict';
  if (window.tcAsiSkLog) return;
  const el = (t, txt, cls) => { const n = document.createElement(t); if (txt !== undefined) n.textContent = String(txt ?? ''); if (cls) n.className = cls; return n; };
  const lib = () => import('/integrations/suite/asi-sk-log.mjs');
  const st = () => { const s = window.state || (window.state = {}); if (!Array.isArray(s.asiSkLog)) s.asiSkLog = []; return s; };
  const proj = () => (typeof window.currentProject === 'function' ? window.currentProject() : null);
  const user = () => String(window.currentUser?.id || window.currentUser?.name || '');
  const save = m => { try { window.save?.(m, 'ASI / SK log'); } catch (e) { console.warn(e); } };
  async function add(input) { const {createEntry} = await lib(); const p = proj(); if (!p?.id) throw Error('Open a project first.'); const e = createEntry(st().asiSkLog, {...input, projectId: p.id}, {user: user(), id: globalThis.crypto?.randomUUID?.()}); st().asiSkLog.push(e); save(e.number + ' logged'); return e; }
  async function setStatus(id, status, opts = {}) { const {advance} = await lib(); const s = st(); const i = s.asiSkLog.findIndex(e => e.id === id); if (i < 0) throw Error('Entry not found'); s.asiSkLog[i] = advance(s.asiSkLog[i], status, {...opts, user: user()}); save(s.asiSkLog[i].number + ' ' + status); return s.asiSkLog[i]; }
  function render() {
    const host = document.getElementById('drawings'); if (!host || document.getElementById('tcAsiSk')) return;
    const p = proj(); const card = el('div', undefined, 'card section'); card.id = 'tcAsiSk';
    card.append(el('h3', 'ASI / SK log' + (p ? ' — ' + p.name : '')), el('p', 'Numbered architect supplemental instructions and sketches, with the sheets and revisions they change. Entries with cost or time impact need a linked change order before they are marked incorporated.', 'split-note'));
    const status = el('p', '', 'split-note'); const f = el('div'); const i = {};
    const sel = el('select'); for (const t of ['ASI', 'SK']) { const o = el('option', t); o.value = t; sel.append(o); } i.type = sel; f.append(el('label', 'Type '), sel);
    for (const [k, l, t] of [['title', 'Title', 'text'], ['issuedBy', 'Issued by', 'text'], ['issuedDate', 'Date', 'date'], ['externalRef', 'Architect ref', 'text'], ['sheets', 'Sheets (e.g. A101 rev 2, S201)', 'text']]) { const x = el('input'); x.type = t; i[k] = x; const lb = el('label', l + ' '); lb.append(x); f.append(lb); }
    for (const [k, l] of [['costImpact', 'Cost impact'], ['timeImpact', 'Time impact']]) { const x = el('input'); x.type = 'checkbox'; i[k] = x; const lb = el('label', ' ' + l); lb.prepend(x); f.append(lb); }
    i.issuedDate.value = new Date().toISOString().slice(0, 10);
    const b = el('button', 'Log entry', 'btn'); b.type = 'button';
    b.onclick = async () => { try { const sheets = i.sheets.value.split(',').map(s => { const m = s.trim().match(/^(\S+)(?:\s+rev\.?\s*(\S+))?$/i); return m ? {sheet: m[1], revision: m[2] || ''} : null; }).filter(Boolean); const e = await add({type: i.type.value, title: i.title.value, issuedBy: i.issuedBy.value, issuedDate: i.issuedDate.value, externalRef: i.externalRef.value, sheets, costImpact: i.costImpact.checked, timeImpact: i.timeImpact.checked}); status.textContent = e.number + ' logged.'; draw(); } catch (x) { status.textContent = x.message; } };
    f.append(b); const list = el('div');
    function draw() {
      list.replaceChildren(); const rows = st().asiSkLog.filter(e => p && e.projectId === p.id).sort((a, b) => a.number.localeCompare(b.number));
      const t = el('table'); const h = el('tr'); for (const c of ['No.', 'Title', 'Date', 'Sheets', 'Impact', 'Status', '']) h.append(el('th', c)); t.append(h);
      for (const e of rows) { const tr = el('tr'); for (const v of [e.number, e.title, e.issuedDate, e.sheets.map(s => s.sheet + (s.revision ? ' r' + s.revision : '')).join(', '), [e.costImpact && 'Cost', e.timeImpact && 'Time'].filter(Boolean).join(' + ') || '—', e.status + (e.changeOrderId ? ' · CO ' + e.changeOrderId : '')]) tr.append(el('td', v));
        const td = el('td'); const next = {issued: ['acknowledged', 'priced', 'incorporated', 'void'], acknowledged: ['priced', 'incorporated', 'void'], priced: ['incorporated', 'void']}[e.status] || [];
        for (const s of next) { const bb = el('button', s, 'btn'); bb.type = 'button'; bb.onclick = async () => { try { const opts = {}; if (s === 'void') { opts.reason = window.prompt('Reason for voiding'); if (!opts.reason) return; } if (s === 'incorporated' && (e.costImpact || e.timeImpact) && !e.changeOrderId) { opts.changeOrderId = window.prompt('Approved change order number'); if (!opts.changeOrderId) return; } await setStatus(e.id, s, opts); draw(); } catch (x) { status.textContent = x.message; } }; td.append(bb); }
        tr.append(td); t.append(tr); }
      list.append(rows.length ? t : el('p', 'No ASIs or sketches logged for this project.', 'split-note'));
    }
    card.append(f, status, list); host.append(card); draw();
  }
  const prev = window.renderDrawings;
  if (typeof prev === 'function') window.renderDrawings = function () { const r = prev.apply(this, arguments); render(); return r; };
  window.tcAsiSkLog = {add, setStatus, render};
})();
