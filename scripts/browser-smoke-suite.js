// Manual browser smoke test (needs Playwright + Chromium): node scripts/browser-smoke-suite.js
// Serves the repo through api/app.js with a fake Supabase URL (all external requests blocked), loads the
// suite modules, and exercises the timecard approval flow and ledger snapshot in a real browser.
const http=require('http'),fs=require('fs'),path=require('path');const ROOT=require('path').resolve(__dirname,'..');
process.env.NEXT_PUBLIC_SUPABASE_URL='https://fake.supabase.test';process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='sb_publishable_fake';
process.chdir(ROOT);const app=require(ROOT+'/api/app.js');
const types={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const srv=http.createServer((q,s)=>{const u=new URL(q.url,'http://x');if(u.pathname==='/'||u.pathname==='/index.html'){const res={headers:{},setHeader(k,v){s.setHeader(k,v)},status(c){s.statusCode=c;return this},end(b){s.end(b)},send(b){s.end(b)},json(o){s.setHeader('content-type','application/json');s.end(JSON.stringify(o))}};return app(q,res)}const f=path.join(ROOT,decodeURIComponent(u.pathname));if(!f.startsWith(ROOT)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){s.statusCode=404;return s.end()}s.setHeader('content-type',types[path.extname(f)]||'application/octet-stream');fs.createReadStream(f).pipe(s)}).listen(8611,async()=>{
 const {chromium}=require('playwright');const b=await chromium.launch();const pg=await b.newPage();const errs=[];pg.on('pageerror',e=>errs.push(e.message));
 await pg.route(/^https?:\/\/(?!localhost:8611)/,r=>r.abort());
 await pg.goto('http://localhost:8611/');await pg.waitForTimeout(4000);
 const r=await pg.evaluate(async()=>{try{await window.tcLoadR1Modules?.(['r1-suite-integration.js','r1-suite-ledger-sync.js','r1-timecards.js'])}catch(e){}const o={loader:typeof window.tcLoadR1Modules,ledger:!!window.tcSuiteLedger,timecards:!!window.tcTimecards,suite:!!window.tcSuiteIntegration};
   try{const m=await import('/integrations/suite/timecards.mjs');o.libLoads=typeof m.exportBatch==='function'}catch(e){o.libErr=e.message}
   try{const m=await import('/integrations/suite/tc-state-snapshot.mjs');o.snapLoads=typeof m.snapshotFromTcState==='function'}catch(e){o.snapErr=e.message}
   window.currentProject=()=>({id:'p1',name:'Orchard (synthetic)'});window.currentUser={id:'f1',name:'Foreman',role:'foreman'};window.state=window.state||{};
   try{const host=document.getElementById('timesheets')||document.body.appendChild(Object.assign(document.createElement('div'),{id:'timesheets'}));window.tcTimecards?.render();o.timecardPanel=!!document.getElementById('tcTimecards');
     await window.tcTimecards.add({employee:'Joe',date:'2026-12-14',costCode:'06 10 00',regular:8,overtime:0});const e=window.state.timecards[0];await window.tcTimecards.act(e.id,'submit');window.currentUser={id:'pm1',role:'pm'};await window.tcTimecards.act(e.id,'approve');o.flow=window.state.timecards[0].status;
     try{await window.tcTimecards.act(e.id,'submit')}catch(x){o.lockedMsg=x.message}}catch(e){o.tcErr=e.message}
   try{const host=document.getElementById('integrations')||document.body.appendChild(Object.assign(document.createElement('div'),{id:'integrations'}));window.tcSuiteLedger?.attach();o.ledgerPanel=!!document.getElementById('tcSuiteLedgerCard');const s=await window.tcSuiteLedger.snapshot();o.snapshotProject=s.project.id}catch(e){o.ledErr=e.message}
   return o});
 console.log(JSON.stringify(r));console.log('page errors:',errs.slice(0,5).join(' | ')||'none');await b.close();srv.close()});
