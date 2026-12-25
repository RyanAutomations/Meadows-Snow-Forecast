// Offline UI test: serves ../app, intercepts every API call with mock data, drives an iPhone-size browser.
// Usage: node tests/run.js <mode>   modes: credits | audio | parking | speak | report | sum | accuracy | abouttab | hint | about | grid | near | ski | ok | sp | override | badmodel | nosnotel | fail | offline2
// Needs Playwright: npm i -D playwright && npx playwright install chromium
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('/opt/npm-tools/node_modules/playwright')); }
const http=require('http'), fs=require('fs'), path=require('path');
const M=require('./mock.js');
const ROOT=path.resolve(__dirname,'..','app');
const OUT=path.join(__dirname,'output'); fs.mkdirSync(OUT,{recursive:true});
const srv=http.createServer((q,s)=>{ let p=decodeURIComponent(q.url.split('?')[0]); if(p.endsWith('/'))p+='index.html'; const f=path.join(ROOT,p); if(!fs.existsSync(f)){s.writeHead(404);return s.end();} const ext=path.extname(f); s.writeHead(200,{'content-type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'}[ext]||'text/plain'}); fs.createReadStream(f).pipe(s); }).listen(8765);
(async()=>{
  const mode=process.argv[2]||'ok';
  const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true,isMobile:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', serviceWorkers:'block'});
  const pg=await ctx.newPage(); const logs=[]; pg.on('console',m=>logs.push(m.type()+': '+m.text())); pg.on('pageerror',e=>logs.push('PAGEERR '+e.message));
  const reqs=[];
  await pg.route(/open-meteo\.com|weather\.gov|usda\.gov/, async (route)=>{ const u=new URL(route.request().url()); reqs.push(u.hostname+u.pathname+' models='+u.searchParams.get('models'));
    const j=(o)=>route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(o)});
    if(mode==='fail') return route.abort();
    if(u.hostname==='api.open-meteo.com'){ if(u.searchParams.get('hourly')==='snow_depth'){ const els=u.searchParams.get('elevation').split(','); return j(els.map((e,i)=>({hourly_units:{time:'iso8601',snow_depth:'m'},hourly:{time:M.times1(),snow_depth:Array(24).fill(0.6+0.2*i)}}))); } const models=u.searchParams.get('models').split(',');
      if(mode==='badmodel' && models.includes('ecmwf_ifs')) return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:true,reason:'Invalid model'})});
      if(u.searchParams.get('hourly').includes('hPa')) return j(M.upper());
      if(u.searchParams.get('hourly')==='snow_depth'){ const els=u.searchParams.get('elevation').split(','); return j(els.map((e,i)=>({hourly_units:{time:'iso8601',snow_depth:'m'},hourly:{time:M.times1(),snow_depth:Array(24).fill(0.6+0.2*i)}}))); } return j(M.det(models,u.searchParams.get('elevation').split(',').map(Number),+(u.searchParams.get('past_days')||0))); }
    if(u.hostname==='ensemble-api.open-meteo.com'){ const m=u.searchParams.get('models'); return j(m==='gfs05'?M.ens(31,35):M.ens(51,15)); }
    if(u.hostname==='wcc.sc.egov.usda.gov'){ if(mode==='nosnotel') return route.abort(); if(u.searchParams.get('duration')==='HOURLY'){ const hv=[]; for(let k=30;k>=0;k--){ const d=new Date(Date.now()-k*3600e3); const loc=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Los_Angeles',dateStyle:'short',timeStyle:'short'}).format(d); hv.push({date:loc,value:34+Math.max(0,(24-k))*0.25}); } return j([{stationTriplet:'651:OR:SNTL',data:[{stationElement:{elementCode:'SNWD'},values:hv}]}]); } const vals=[]; for(let k=10;k>=0;k--){ const d=new Date(Date.now()-k*86400e3).toISOString().slice(0,10); vals.push({date:d,value:30+(10-k)}); } return j([{stationTriplet:'651:OR:SNTL',data:[{stationElement:{elementCode:'SNWD',storedUnitCode:'in'},values:vals},{stationElement:{elementCode:'WTEQ'},values:vals.map(v=>({date:v.date,value:v.value*0.3}))}]}]); }
    if(u.pathname.startsWith('/points')) return j({properties:{gridId:'PQR',gridX:150,gridY:90,forecastGridData:'https://api.weather.gov/gridpoints/PQR/150,90'}});
    if(u.pathname.startsWith('/gridpoints')) return j(M.nwsGrid());
    if(u.pathname.startsWith('/alerts')) return j({features:[{properties:{event:'Winter Storm Warning',headline:'Winter Storm Warning until Tue 4 AM',ends:new Date(Date.now()+86400e3).toISOString(),description:'Heavy snow expected above 4000 ft. Total accumulations 12 to 20 inches.'}}]});
    if(u.pathname.includes('/types/AFD/locations')) return j({'@graph':[{id:'abc','@id':'https://api.weather.gov/products/abc'}]});
    if(u.pathname.startsWith('/products/')) return j({issuanceTime:new Date().toISOString(),productText:'Area Forecast Discussion\nNational Weather Service Portland OR\n\n.SYNOPSIS...A strong atmospheric river arrives tonight with heavy Cascade snow.\n\n&&'});
    return route.abort();
  });
  await pg.route(/hdrelay\.com/, (route)=>route.fulfill({status:200,contentType:'image/png',body:fs.readFileSync(path.join(ROOT,'icons','icon-512.png'))}));
  if(mode==='speak'||mode==='audio') await pg.addInitScript(()=>{
    // Fake speech engine: records what would be said, finishes each sentence after 30 ms
    const said=[]; window.__said=said; let cur=null, timer=null;
    window.SpeechSynthesisUtterance=function(t){ this.text=t; };
    const fake={ speaking:false, paused:false, getVoices:()=>[{name:'Samantha',lang:'en-US',localService:true},{name:'Ava (Premium)',lang:'en-US'}],
      speak(u){ cur=u; said.push({t:u.text,rate:u.rate,voice:u.voice&&u.voice.name,at:performance.now()|0}); this.speaking=true; setTimeout(()=>u.onstart&&u.onstart(),5); const go=()=>{ timer=setTimeout(()=>{ if(fake.paused){ go(); return; } fake.speaking=false; u.onend&&u.onend(); },400); }; go(); },
      cancel(){ clearTimeout(timer); if(cur&&cur.onerror) cur.onerror({error:'interrupted'}); cur=null; this.speaking=false; },
      pause(){ this.paused=true; }, resume(){ this.paused=false; } };
    Object.defineProperty(window,'speechSynthesis',{value:fake,configurable:true});
  });
  await pg.goto('http://localhost:8765/'); await pg.waitForTimeout(2500);
  if(mode==='offline2'){ await pg.route(/open-meteo\.com|weather\.gov/, r=>r.abort()); await pg.reload(); await pg.waitForTimeout(2000); }
  await pg.screenshot({path:`${OUT}/shot-${mode}.png`,fullPage:false});
  if(mode==='sp'){
    await pg.click('#viewSwitch button[data-view="extended"]'); await pg.waitForTimeout(300);
    await pg.screenshot({path:`${OUT}/sp-${mode}.png`});
    const box=await pg.locator('#spPlot').boundingBox();
    // simulate finger scrub
    const cdp=await ctx.newCDPSession(pg);
    const y=box.y+box.height*0.6; const pts=[0.05,0.2,0.4,0.55];
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width*pts[0],y}]});
    for(const f of pts.slice(1)) await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:box.x+box.width*f,y}]});
    await pg.waitForTimeout(150);
    await pg.screenshot({path:`${OUT}/sp-scrub-${mode}.png`});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    console.log('selected after scrub:', await pg.evaluate(()=>document.querySelector('.co-date').textContent.trim()));
    await pg.click('#spZoom button[data-zoom="zoom"]'); await pg.waitForTimeout(200);
    await pg.evaluate(()=>document.getElementById('spScroll').scrollLeft=300); await pg.waitForTimeout(100);
    const b2=await pg.locator('#spScroll').boundingBox(); await pg.mouse.click(b2.x+150,b2.y+150); await pg.waitForTimeout(150);
    await pg.locator('.sp-card').screenshot({path:`${OUT}/sp-zoom-${mode}.png`});
    console.log('zoom selected:', await pg.evaluate(()=>document.querySelector('.co-date').textContent.trim()));
    await pg.evaluate(()=>window.scrollTo(0,900)); await pg.screenshot({path:`${OUT}/sp-lower-${mode}.png`});
    console.log('start:', await pg.textContent('#spStartSrc'));
  }
  if(mode==='override'){
    await pg.click('#viewSwitch button[data-view="extended"]'); await pg.waitForTimeout(200);
    await pg.click('#spSetBtn'); await pg.fill('#depthVal','50'); await pg.selectOption('#depthZone','base');
    await pg.click('#depthDlg button[value="save"]'); await pg.waitForTimeout(200);
    console.log('override:', await pg.textContent('#spStartVal'), '|', await pg.textContent('#spStartSrc'));
    await pg.click('#zoneTabs button[data-zone="summit"]'); await pg.waitForTimeout(150);
    console.log('summit:', await pg.textContent('#spStartVal'), '|', await pg.textContent('#spStartSrc'));
    await pg.click('#spSetBtn'); await pg.click('#depthClear'); await pg.waitForTimeout(150);
    console.log('cleared:', await pg.textContent('#spStartSrc'));
    await pg.screenshot({path:`${OUT}/sp-override.png`});
  }
  if(mode!=='grid' && mode!=='sum' && mode!=='report' && mode!=='speak' && mode!=='parking' && mode!=='audio' && mode!=='credits' && mode!=='fail' && mode!=='offline2' && await pg.$('#viewSwitch button[data-view="near"]')){ await pg.click('#viewSwitch button[data-view="near"]'); await pg.waitForTimeout(200); }
  if(mode==='accuracy'){ await pg.evaluate(()=>{const c=document.getElementById('accCard'); c.querySelector('details').open=true; c.scrollIntoView();}); await pg.waitForTimeout(300); console.log('acc summary:', await pg.textContent('#accSummary')); await pg.screenshot({path:`${OUT}/accuracy.png`}); await pg.evaluate(()=>window.scrollBy(0,650)); await pg.screenshot({path:`${OUT}/accuracy2.png`}); await pg.evaluate(()=>window.scrollBy(0,650)); await pg.screenshot({path:`${OUT}/accuracy3.png`}); }
  if(mode==='abouttab'){ await pg.click('#tabBar [data-tab="about"]'); await pg.waitForTimeout(900); console.log('about open:', await pg.evaluate(()=>document.querySelector('#aboutCard details').open), 'top:', await pg.evaluate(()=>Math.round(document.getElementById('aboutCard').getBoundingClientRect().top))); await pg.screenshot({path:`${OUT}/about-tab.png`}); }
  if(mode==='hint'){ const vis=()=>pg.evaluate(()=>getComputedStyle(document.getElementById('installHint')).display); console.log('hint shown:', await vis()); await pg.click('#installClose'); console.log('after X:', await vis()); await pg.reload(); await pg.waitForTimeout(1500); console.log('after reload:', await vis()); }
  if(mode==='about'){ await pg.evaluate(()=>{document.querySelector('#aboutCard details').open=true; document.getElementById('aboutCard').scrollIntoView();}); await pg.waitForTimeout(200); await pg.screenshot({path:`${OUT}/about.png`}); await pg.evaluate(()=>window.scrollBy(0,700)); await pg.screenshot({path:`${OUT}/about2.png`}); }
  if(mode==='parking'){
    await pg.evaluate(()=>{ const h=document.getElementById('installHint'); if(h) h.hidden=true; });
    await pg.click('#tabBar [data-tab="parking"]'); await pg.waitForTimeout(500);
    console.log('parking:', JSON.stringify(await pg.evaluate(()=>({on:[...document.querySelectorAll('#tabBar .on')].map(b=>b.dataset.tab).join(), shown:!document.getElementById('viewParking').hidden, grid:getComputedStyle(document.getElementById('viewGrid')).display, rows:document.querySelectorAll('.pk-row').length, dots:document.querySelectorAll('.pk-chart circle:not(.pk-none)').length, none:document.querySelectorAll('.pk-chart .pk-none').length, trs:document.querySelectorAll('.pk-table tbody tr').length, stats:[...document.querySelectorAll('.pk-stats li')].map(l=>l.textContent).join(' | '), tabsW:[...document.querySelectorAll('#tabBar button')].map(b=>Math.round(b.getBoundingClientRect().width)+':'+(b.scrollWidth>b.clientWidth+1?'CLIP':'ok')).join(' '), overflow:document.documentElement.scrollWidth}))));
    await pg.screenshot({path:`${OUT}/parking-1.png`});
    await pg.evaluate(()=>window.scrollBy(0,620)); await pg.screenshot({path:`${OUT}/parking-2.png`});
    await pg.click('#tabBar [data-tab="report"]'); await pg.waitForTimeout(300);
    console.log('to report:', JSON.stringify(await pg.evaluate(()=>({park:!document.getElementById('viewParking').hidden, rep:!document.getElementById('viewReport').hidden, on:[...document.querySelectorAll('#tabBar .on')].map(b=>b.dataset.tab).join(), modes:document.body.className}))));
    await pg.click('#tabBar [data-tab="parking"]'); await pg.click('#tabBar [data-tab="forecast"]'); await pg.waitForTimeout(200);
    console.log('to forecast:', JSON.stringify(await pg.evaluate(()=>({park:!document.getElementById('viewParking').hidden, on:[...document.querySelectorAll('#tabBar .on')].map(b=>b.dataset.tab).join(), grid:getComputedStyle(document.getElementById('viewGrid')).display}))));
  }
  if(mode==='credits'){
    await pg.evaluate(()=>{ const h=document.getElementById('installHint'); if(h) h.hidden=true; });
    await pg.click('#tabBar [data-tab="report"]'); await pg.waitForTimeout(500);
    const links=()=>pg.evaluate(()=>[...document.querySelectorAll('.rep-credit a, #appFooter a, .disclaimer a')].filter(a=>a.offsetParent!==null||a.closest('details')).map(a=>`${a.textContent.trim()} -> ${a.href} [${a.target} ${a.rel}]`));
    console.log('report credits:', JSON.stringify(await pg.evaluate(()=>[...document.querySelectorAll('.rep-credit')].map(f=>f.tagName+': '+f.textContent.trim()))));
    console.log('meta line kept:', await pg.textContent('.rep-head .small.muted'));
    console.log('links:', JSON.stringify(await links()));
    console.log('footer visible on report tab:', await pg.evaluate(()=>getComputedStyle(document.getElementById('appFooter')).display!=='none'));
    await pg.screenshot({path:`${OUT}/credits-1.png`});
    await pg.evaluate(()=>document.querySelector('.rep-stake').scrollIntoView()); await pg.evaluate(()=>window.scrollBy(0,-80)); await pg.screenshot({path:`${OUT}/credits-2.png`});
    await pg.evaluate(()=>window.scrollTo(0,document.body.scrollHeight)); await pg.waitForTimeout(200); await pg.screenshot({path:`${OUT}/credits-3.png`});
    await pg.click('#tabBar [data-tab="about"]'); await pg.waitForTimeout(500);
    await pg.evaluate(()=>{ const d=document.querySelector('#aboutCard details'); d.open=true; document.querySelector('#aboutCard .disclaimer').scrollIntoView(); window.scrollBy(0,-120); });
    await pg.waitForTimeout(200); await pg.screenshot({path:`${OUT}/credits-4.png`});
    console.log('about disclaimer:', await pg.textContent('#aboutCard .disclaimer'));
  }
  if(mode==='audio'){
    // needs: node tests/fixtures/make-report-audio.mjs
    await pg.evaluate(()=>{ const h=document.getElementById('installHint'); if(h) h.hidden=true; });
    await pg.click('#tabBar [data-tab="report"]'); await pg.waitForTimeout(500);
    const st=()=>pg.evaluate(()=>({mode:PLAY.mode, btn:document.querySelector('#repListen span').textContent, t:+(PLAY.audio?PLAY.audio.currentTime:0).toFixed(2), rate:PLAY.audio?PLAY.audio.playbackRate:null, paused:PLAY.audio?PLAY.audio.paused:null, time:document.getElementById('repTime').textContent, hl:(document.querySelector('.rep-saying')||{}).textContent?.slice(0,28)||null, stop:!document.getElementById('repStop').hidden, said:(window.__said||[]).length}));
    console.log('idle:', JSON.stringify(await st()));
    await pg.click('#repListen'); await pg.waitForTimeout(1200);
    console.log('playing ~1s:', JSON.stringify(await st()));
    await pg.waitForTimeout(3300);
    console.log('playing ~4.5s (para 2):', JSON.stringify(await st()));
    await pg.screenshot({path:`${OUT}/audio-1.png`});
    await pg.click('#repListen'); const tp=(await st()).t; await pg.waitForTimeout(600);
    console.log('paused:', JSON.stringify(await st()), 'frozen:', tp===(await st()).t);
    await pg.click('#repRate'); console.log('rate after tap:', JSON.stringify(await st()));
    await pg.click('#repListen'); await pg.waitForTimeout(300);
    await pg.click('#tabBar [data-tab="forecast"]'); await pg.waitForTimeout(800);
    console.log('other tab, still playing:', JSON.stringify(await pg.evaluate(()=>({paused:PLAY.audio.paused, t:PLAY.audio.currentTime.toFixed(2), mode:PLAY.mode}))));
    await pg.click('#tabBar [data-tab="report"]'); await pg.waitForTimeout(400);
    console.log('back on report:', JSON.stringify(await st()));
    await pg.click('#repStop'); await pg.waitForTimeout(150);
    console.log('stopped:', JSON.stringify(await st()));
    await pg.click('#repListen'); await pg.waitForTimeout(8500);
    console.log('played to end:', JSON.stringify(await st()));
    // broken recording: UI must not act like it's playing, then the next tap uses the phone voice
    if((await st()).mode) await pg.click('#repStop');
    await pg.evaluate(()=>{ REP.data.audio.src='data/missing.mp3?v=x'; REP.data.audio.hash='broken'; });
    await pg.click('#repListen'); await pg.waitForTimeout(1200);
    console.log('broken src:', JSON.stringify(await st()));
    await pg.screenshot({path:`${OUT}/audio-2.png`});
    await pg.click('#repListen'); await pg.waitForTimeout(300);
    console.log('fallback tap:', JSON.stringify(await st()));
    await pg.click('#repStop');
  }
  if(mode==='speak'){
    await pg.evaluate(()=>{ const h=document.getElementById('installHint'); if(h) h.hidden=true; });
    await pg.click('#tabBar [data-tab="report"]'); await pg.waitForTimeout(500);
    await pg.screenshot({path:`${OUT}/speak-0.png`});
    await pg.click('#repListen'); await pg.waitForTimeout(60);
    console.log('playing:', await pg.textContent('#repListen'), 'stop shown:', await pg.evaluate(()=>!document.getElementById('repStop').hidden));
    await pg.waitForTimeout(500);
    await pg.click('#repListen'); const n1=await pg.evaluate(()=>__said.length); await pg.screenshot({path:`${OUT}/speak-1.png`}); await pg.waitForTimeout(900);
    console.log('paused:', await pg.textContent('#repListen'), 'no progress while paused:', n1===await pg.evaluate(()=>__said.length), 'highlighted:', await pg.evaluate(()=>document.querySelector('.rep-saying')?.textContent.slice(0,30)));
    await pg.click('#repListen'); await pg.click('#repRate'); await pg.waitForTimeout(3500);
    const said=await pg.evaluate(()=>__said);
    console.log('said:', JSON.stringify(said.map(x=>x.at+' '+x.t.slice(0,18))));
    console.log('voices:', [...new Set(said.map(x=>x.voice))].join(), 'rates:', [...new Set(said.map(x=>x.rate))].join(), 'rate btn:', await pg.textContent('#repRate'));
    console.log('done:', await pg.textContent('#repListen'), 'highlight left:', await pg.evaluate(()=>document.querySelectorAll('.rep-saying').length));
    await pg.click('#repListen'); await pg.waitForTimeout(20); await pg.click('#tabBar [data-tab="forecast"]'); await pg.waitForTimeout(100);
    console.log('left tab -> stopped:', await pg.evaluate(()=>!SAY.on && !speechSynthesis.speaking));
  }
  if(mode==='report'){
    await pg.evaluate(()=>{ const h=document.getElementById('installHint'); if(h) h.hidden=true; });
    await pg.click('#tabBar [data-tab="report"]'); await pg.waitForTimeout(700);
    const info=()=>pg.evaluate(()=>({on:[...document.querySelectorAll('#tabBar .on')].map(b=>b.dataset.tab).join(), reportShown:!document.getElementById('viewReport').hidden, gridShown:getComputedStyle(document.getElementById('viewGrid')).display, navShown:getComputedStyle(document.querySelector('.sticky-nav')).display, size:getComputedStyle(document.querySelector('.rep-text')).fontSize, scripts:document.querySelectorAll('#viewReport script, #viewReport img[onerror], #viewReport [style]:not(#viewReport)').length, badLinks:[...document.querySelectorAll('#viewReport a')].filter(a=>/^javascript/i.test(a.getAttribute('href')||'')).length, emptyP:[...document.querySelectorAll('#viewReport .rep-text p')].filter(p=>!p.textContent.trim()).length, posted:document.querySelector('.rep-head .small').textContent, stake:document.getElementById('repStakeNote').textContent, chips:document.querySelectorAll('.rep-chip').length, sections:[...document.querySelectorAll('.rep-card h2')].map(h=>h.textContent).join('|'), overflow:document.documentElement.scrollWidth}));
    console.log('open:', JSON.stringify(await info()));
    await pg.screenshot({path:`${OUT}/report-1.png`});
    await pg.click('#repBigger'); await pg.click('#repBigger');
    console.log('bigger:', await pg.evaluate(()=>getComputedStyle(document.querySelector('.rep-text')).fontSize), 'saved:', await pg.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.includes('settings')))).reportSize));
    await pg.evaluate(()=>window.scrollBy(0,700)); await pg.screenshot({path:`${OUT}/report-2.png`});
    await pg.evaluate(()=>window.scrollBy(0,800)); await pg.screenshot({path:`${OUT}/report-3.png`});
    await pg.click('#tabBar [data-tab="forecast"]'); await pg.waitForTimeout(300);
    console.log('back to forecast:', JSON.stringify(await pg.evaluate(()=>({on:[...document.querySelectorAll('#tabBar .on')].map(b=>b.dataset.tab).join(), reportShown:!document.getElementById('viewReport').hidden, grid:getComputedStyle(document.getElementById('viewGrid')).display}))));
    await pg.click('#tabBar [data-tab="report"]'); await pg.waitForTimeout(300);
    console.log('reopen size kept:', await pg.evaluate(()=>getComputedStyle(document.querySelector('.rep-text')).fontSize));
  }
  if(mode==='sum'){
    await pg.evaluate(()=>{ const h=document.getElementById('installHint'); if(h) h.hidden=true; document.getElementById('sumCard').scrollIntoView(); window.scrollBy(0,-260); });
    await pg.waitForTimeout(200);
    const read=()=>pg.evaluate(()=>({range:document.getElementById('sumRange').textContent, zones:[...document.querySelectorAll('#sumZones .st-z')].map(e=>e.dataset.z+'='+e.querySelector('b').textContent+' '+e.querySelector('.st-r').textContent), note:document.getElementById('sumNote').textContent}));
    console.log('default:', JSON.stringify(await read()));
    await pg.screenshot({path:`${OUT}/sum-default.png`});
    // drag the right handle with touch-like mouse moves
    const box=await pg.evaluate(()=>{const r=document.querySelector('.st-slider').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height};});
    const xAt=(i)=>box.x+14+(box.w-28)*i/14;
    await pg.mouse.move(xAt(3),box.y+22); await pg.mouse.down(); await pg.mouse.move(xAt(6),box.y+22,{steps:6}); await pg.mouse.up();
    console.log('drag right to 6:', JSON.stringify(await read()));
    await pg.mouse.move(xAt(0),box.y+22); await pg.mouse.down(); await pg.mouse.move(xAt(2),box.y+22,{steps:6}); await pg.mouse.up();
    console.log('drag left to 2:', JSON.stringify(await read()));
    await pg.screenshot({path:`${OUT}/sum-dragged.png`});
    // check totals against fc.days for days 2..6 (no day 0 partial)
    console.log('expected mid 2..6:', await pg.evaluate(()=>state.fc.days.slice(2,7).reduce((a,d)=>a+(d.zones.mid.snow||0),0).toFixed(2)));
    // cross handles: push left past right
    await pg.evaluate(()=>{const f=document.getElementById('sumFrom'); f.value=10; f.dispatchEvent(new Event('input'));});
    console.log('left past right:', JSON.stringify(await read()), await pg.evaluate(()=>[sumFrom.value,sumTo.value].join('-')));
    await pg.evaluate(()=>{const f=document.getElementById('sumFrom'); f.value=14; f.dispatchEvent(new Event('input'));});
    await pg.mouse.move(xAt(14),box.y+22); await pg.mouse.down(); await pg.mouse.move(xAt(11),box.y+22,{steps:6}); await pg.mouse.up();
    console.log('both at end, drag back:', await pg.evaluate(()=>[sumFrom.value,sumTo.value].join('-')));
    await pg.click('#sumZones [data-z="summit"]'); await pg.waitForTimeout(200);
    console.log('zone after tile tap:', await pg.evaluate(()=>state.settings.zone), 'kept range:', await pg.evaluate(()=>[sumFrom.value,sumTo.value].join('-')));
    console.log('page overflow:', await pg.evaluate(()=>document.documentElement.scrollWidth));
  }
  if(mode==='grid'){
    console.log('view:', await pg.evaluate(()=>state.settings.view));
    await pg.evaluate(()=>{ const h=document.getElementById('installHint'); if(h) h.hidden=true; document.querySelector('.gm').scrollIntoView(); window.scrollBy(0,-150); });
    await pg.screenshot({path:`${OUT}/grid-top.png`});
    await pg.screenshot({path:`${OUT}/grid-full.png`,fullPage:true});
    const info=await pg.evaluate(()=>({cols:document.querySelectorAll('.g-per .gp').length, days:document.querySelectorAll('.g-head .gh').length, w:document.getElementById('gmScroll').scrollWidth, overflow: document.documentElement.scrollWidth}));
    console.log('grid:', JSON.stringify(info));
    console.log('first cols:', await pg.evaluate(()=>[...document.querySelectorAll('.g-per .gp')].slice(0,8).map(e=>e.textContent).join(' ')));
    console.log('base row:', await pg.evaluate(()=>[...document.querySelectorAll('.gr-base .gc')].slice(0,8).map(e=>e.textContent).join(' ')));
    console.log('conf row:', await pg.evaluate(()=>[...document.querySelectorAll('.gr-conf .gc')].filter((e,i)=>i%6==0).map(e=>e.textContent).join(' ')));
    await pg.evaluate(()=>{document.getElementById('gmScroll').scrollLeft=700;}); await pg.waitForTimeout(200);
    await pg.locator('.eg').screenshot({path:`${OUT}/grid-elev-scrolled.png`});
    await pg.click('.gx[data-exp="1"]'); await pg.waitForTimeout(200);
    console.log('after expand cols:', await pg.evaluate(()=>document.querySelectorAll('.g-per .gp').length));
    await pg.locator('.gm').screenshot({path:`${OUT}/grid-expanded.png`});
    await pg.click('.gh .ss >> nth=2'); await pg.waitForTimeout(200);
    console.log('ski dialog:', await pg.evaluate(()=>document.getElementById('ssDlg').open));
    await pg.click('#ssDlg button[value="close"]');
    await pg.evaluate(()=>{document.getElementById('gmScroll').scrollLeft=99999;}); await pg.waitForTimeout(200);
    await pg.locator('.gm').screenshot({path:`${OUT}/grid-end.png`});
    await pg.click('#tabBar [data-tab="snowpack"]'); await pg.waitForTimeout(400);
    console.log('tab snowpack view:', await pg.evaluate(()=>state.settings.view));
  }
  if(mode==='ski'){
    const sc=await pg.evaluate(()=>state.fc.days.map(d=>{const r=skiScore(state.fc,d,'mid'); return d.date.slice(5)+' '+r.score+' '+r.tier.t+(r.est?' (est)':'')+' | '+r.summary;}));
    console.log(sc.join('\n'));
    await pg.click('#nd-1 .ss'); await pg.waitForTimeout(250);
    console.log('dialog open:', await pg.evaluate(()=>document.getElementById('ssDlg').open), '| card stays open:', await pg.evaluate(()=>document.getElementById('nd-1').classList.contains('open')));
    await pg.screenshot({path:`${OUT}/ski-breakdown.png`});
    await pg.click('#ssDlg button[value="close"]');
    await pg.evaluate(()=>window.scrollTo(0,0)); await pg.screenshot({path:`${OUT}/ski-7day.png`});
    await pg.click('#viewSwitch button[data-view="extended"]'); await pg.waitForTimeout(300);
    await pg.locator('.sp-card').screenshot({path:`${OUT}/ski-extended-fit.png`});
    await pg.click('#spZoom button[data-zoom="zoom"]'); await pg.waitForTimeout(200);
    await pg.locator('.sp-card').screenshot({path:`${OUT}/ski-extended-zoom.png`});
    await pg.click('#spZoom button[data-zoom="fit"]');
  }
  if(mode==='near' || mode==='nosnotel'){
    await pg.evaluate(()=>window.scrollTo(0,0)); await pg.screenshot({path:`${OUT}/near-top-${mode}.png`});
    await pg.screenshot({path:`${OUT}/near-full-${mode}.png`,fullPage:true});
    console.log('near summary:', (await pg.textContent('#nearSummary')).replace(/\s+/g,' ').trim());
    console.log('open days:', await pg.evaluate(()=>[...document.querySelectorAll('.nd.open')].map(e=>e.id).join(',')));
    console.log('day1:', (await pg.textContent('#nd-1 .nd-head')).replace(/\s+/g,' ').trim());
    await pg.click('#nd-1 .nd-head'); await pg.waitForTimeout(300); await pg.click('#nd-1 .nd-head'); await pg.waitForTimeout(300);
    await pg.locator('#nd-1').screenshot({path:`${OUT}/near-day1-${mode}.png`});
    await pg.click('#blockSize button[data-hrs="3"]'); await pg.waitForTimeout(200);
    await pg.locator('#nd-0').screenshot({path:`${OUT}/near-3h-${mode}.png`});
    await pg.click('#blockSize button[data-hrs="6"]');
    await pg.click('#zoneTabs button[data-zone="all"]'); await pg.waitForTimeout(200);
    await pg.evaluate(()=>window.scrollTo(0,0)); await pg.screenshot({path:`${OUT}/near-compare-${mode}.png`});
    await pg.locator('#nd-1').screenshot({path:`${OUT}/near-compare-day1-${mode}.png`});
    await pg.click('#viewSwitch button[data-view="extended"]'); await pg.waitForTimeout(300);
    console.log('zone tabs in extended:', await pg.evaluate(()=>document.querySelectorAll('#zoneTabs button').length), 'selected:', await pg.evaluate(()=>document.querySelector('#zoneTabs [aria-selected=true]')?.dataset.zone));
    await pg.screenshot({path:`${OUT}/ext-top-${mode}.png`});
    await pg.evaluate(()=>document.getElementById('days').scrollIntoView()); await pg.screenshot({path:`${OUT}/ext-days-${mode}.png`});
  }
  if(mode==='ok'){
    await pg.screenshot({path:`${OUT}/shot-full.png`,fullPage:true});
    await pg.click('#viewSwitch button[data-view="extended"]'); await pg.waitForTimeout(200);
    await pg.click('#day-1 .day-row'); await pg.waitForTimeout(200);
    const el=await pg.$('#day-1'); await el.scrollIntoViewIfNeeded(); await pg.screenshot({path:`${OUT}/shot-detail.png`});
    await pg.click('#zoneTabs button[data-zone="summit"]'); await pg.waitForTimeout(200);
    await pg.evaluate(()=>window.scrollTo(0,0)); await pg.screenshot({path:`${OUT}/shot-summit.png`});
    const info=await pg.evaluate(()=>{ const fc=JSON.parse(localStorage.getItem('sf.cache.v1')); return {days:fc.days.length, sources:fc.sources, tiles:fc.zones, d:fc.days.map(d=>[d.date, +d.zones.mid.snow.toFixed(1), d.zones.mid.conf, d.zones.mid.tier, Math.round(d.snowLevelFt), Math.round(d.summitOpsGust)])}; });
    console.log(JSON.stringify(info.sources)); console.log(JSON.stringify(info.tiles.mid)); console.log(info.d.map(x=>x.join(' ')).join('\n'));
    console.log('cache bytes', (await pg.evaluate(()=>localStorage.getItem('sf.cache.v1').length)));
  }
  console.log('status:', await pg.textContent('#status'), '| updated:', await pg.textContent('#updated'));
  console.log(reqs.join('\n')); console.log(logs.join('\n'));
  await b.close(); srv.close();
})();
