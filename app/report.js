'use strict';
/* Report tab (v1.9.0): Mt. Hood Meadows' morning conditions report in large, dark, zoomable text,
   plus a live snow stake still. data/report.json is written by report/fetch-report.mjs during deploy.
   Loaded after app.js; uses its helpers ($, esc, isNum, state, saveSettings). Spec: PROJECT_SPEC.md section 20. */

const REP = { data: null, open: false, loaded: false, sizes: [16, 18, 20, 23, 26, 30], stakeAt: 0 };

// Allowlist sanitizer: the feed is HTML from the resort's CMS. Keep text structure, drop everything else.
const REP_TAGS = new Set(['P', 'STRONG', 'B', 'EM', 'I', 'BR', 'UL', 'OL', 'LI', 'A']);
const REP_DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'MATH', 'IMG', 'VIDEO', 'AUDIO', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA']);
function cleanHTML(html) {
  const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
  const walk = (node) => {
    for (const el of [...node.children]) {
      if (REP_DROP.has(el.tagName.toUpperCase())) { el.remove(); continue; }
      walk(el);
      const href = el.tagName === 'A' ? el.getAttribute('href') : null;
      const safeLink = href && /^https?:\/\//i.test(href);
      if (!REP_TAGS.has(el.tagName) || (el.tagName === 'A' && !safeLink)) { el.replaceWith(...el.childNodes); continue; }
      for (const a of [...el.attributes]) el.removeAttribute(a.name);
      if (safeLink) { el.setAttribute('href', href); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener'); }
    }
  };
  const root = doc.body.firstChild;
  walk(root);
  // drop empty paragraphs (the CMS uses <p>&nbsp;</p> as spacers)
  root.querySelectorAll('p').forEach((p) => { if (!p.textContent.trim() && !p.querySelector('br')) p.remove(); });
  return root.innerHTML;
}

function repSize() {
  const s = state.settings.reportSize;
  return REP.sizes.includes(s) ? s : 20;
}
function setRepSize(dir) {
  const i = REP.sizes.indexOf(repSize());
  const n = REP.sizes[Math.max(0, Math.min(REP.sizes.length - 1, i + dir))];
  state.settings.reportSize = n; saveSettings();
  $('#viewReport').style.setProperty('--rep-size', `${n}px`);
  $('#repSmaller').disabled = n === REP.sizes[0];
  $('#repBigger').disabled = n === REP.sizes[REP.sizes.length - 1];
}

const repTime = (iso) => {
  const d = new Date(iso), now = new Date();
  const t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  return days === 0 ? `${t} today` : days === 1 ? `${t} yesterday` : `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} ${t}`;
};

function stakeURL() {
  const base = (REP.data && REP.data.snowstake && REP.data.snowstake.image) || 'https://b15.hdrelay.com/camera/63cadf1f426d0a9136dc81da/snapshot';
  return `${base}${base.includes('?') ? '&' : '?'}t=${REP.stakeAt}`;
}
function loadStake(force) {
  const img = $('#repStake');
  if (!img) return;
  if (force || !REP.stakeAt || Date.now() - REP.stakeAt > 5 * 60e3) REP.stakeAt = Date.now();
  const url = stakeURL();
  $('#repStakeNote').textContent = 'Loading...';
  img.onload = () => { $('#repStakeNote').textContent = `Loaded ${new Date(REP.stakeAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. The camera's own time is stamped on the image.`; };
  img.onerror = () => { $('#repStakeNote').textContent = 'Camera image not available right now.'; };
  img.src = url;
  $('#repStakeLink').href = url;
}

// ---- Read aloud (v1.10.0): Web Speech API, built into iOS Safari. No network, no keys. ----
const SAY = { on: false, paused: false, queue: [], idx: 0, rates: [0.9, 1, 1.15, 1.3] };
const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
const sayRate = () => (SAY.rates.includes(state.settings.reportRate) ? state.settings.reportRate : 1);

// Make report shorthand sound right: "5:12AM:" -> "5:12 AM.", "9am-4pm" -> "9 AM to 4 PM"
function speakable(t) {
  return t
    .replace(/(\d)(?::(\d\d))?\s*(a|p)\.?m\.?\b/gi, (m0, h, mm, ap) => `${h}${mm ? ':' + mm : ''} ${ap.toUpperCase()}M`)
    .replace(/(\d(?::\d\d)? [AP]M)\s*[-\u2013]\s*(\d)/g, '$1 to $2')
    .replace(/^(\d{1,2}:\d\d [AP]M):/, '$1.')
    .replace(/\s+/g, ' ').trim();
}
function sentences(t) {
  const out = []; let cur = '';
  for (const part of t.split(/(?<=[.!?])\s+/)) {
    if ((cur + ' ' + part).length > 240 && cur) { out.push(cur); cur = part; } else cur = cur ? `${cur} ${part}` : part;
  }
  if (cur) out.push(cur);
  return out;
}
function pickVoice() {
  const vs = speechSynthesis.getVoices().filter((v) => /^en[-_]US/i.test(v.lang));
  return vs.find((v) => /premium/i.test(v.name)) || vs.find((v) => /enhanced/i.test(v.name))
    || vs.find((v) => /^(Samantha|Ava|Allison|Susan|Zoe|Evan|Nathan|Tom)\b/.test(v.name)) || vs.find((v) => v.localService) || vs[0] || null;
}
function sayButtons() {
  const go = $('#repListen'), stop = $('#repStop'), rate = $('#repRate');
  if (!go) return;
  go.querySelector('span').textContent = !SAY.on ? 'Listen' : SAY.paused ? 'Resume' : 'Pause';
  go.querySelector('.ico-play').style.display = !SAY.on || SAY.paused ? '' : 'none';
  go.querySelector('.ico-pause').style.display = SAY.on && !SAY.paused ? '' : 'none';
  go.setAttribute('aria-pressed', String(SAY.on && !SAY.paused));
  stop.hidden = !SAY.on;
  rate.textContent = `${sayRate()}x`;
}
function sayMark(el) {
  document.querySelectorAll('.rep-saying').forEach((x) => x.classList.remove('rep-saying'));
  if (!el) return;
  el.classList.add('rep-saying');
  const r = el.getBoundingClientRect();
  if (r.top < 70 || r.bottom > window.innerHeight - 90) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function sayStop() {
  SAY.on = false; SAY.paused = false; SAY.queue = []; SAY.idx = 0;
  if (canSpeak()) speechSynthesis.cancel();
  sayMark(null); sayButtons();
}
function sayNext() {
  if (!SAY.on) return;
  if (SAY.idx >= SAY.queue.length) { sayStop(); return; }
  const item = SAY.queue[SAY.idx];
  const u = new SpeechSynthesisUtterance(item.text);
  const v = pickVoice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
  u.rate = sayRate();
  u.onstart = () => sayMark(item.el);
  u.onend = () => { if (SAY.on && SAY.queue[SAY.idx] === item) { SAY.idx++; sayNext(); } };
  u.onerror = (e) => { if (e.error !== 'interrupted' && e.error !== 'canceled') { SAY.idx++; sayNext(); } };
  speechSynthesis.speak(u);
}
// One utterance per sentence: keeps iOS from cutting off long text, and lets pause / speed changes land quickly.
function sayStart() {
  const els = [...document.querySelectorAll('#viewReport .rep-today p, #viewReport .rep-today, #viewReport .rep-narr p')]
    .filter((el) => !el.querySelector('p') && el.textContent.trim());
  SAY.queue = [];
  els.forEach((el, i) => {
    if (i === els.findIndex((x) => x.closest('.rep-narr'))) SAY.queue.push({ el, text: 'Weather report.' });
    for (const t of sentences(speakable(el.textContent))) SAY.queue.push({ el, text: t });
  });
  if (!SAY.queue.length) return;
  speechSynthesis.cancel();
  SAY.on = true; SAY.paused = false; SAY.idx = 0;
  sayButtons(); sayNext();
}
function sayToggle() {
  if (!canSpeak()) return;
  if (!SAY.on) { sayStart(); return; }
  if (SAY.paused) { SAY.paused = false; speechSynthesis.resume(); } else { SAY.paused = true; speechSynthesis.pause(); }
  sayButtons();
}
function sayCycleRate() {
  const i = SAY.rates.indexOf(sayRate());
  state.settings.reportRate = SAY.rates[(i + 1) % SAY.rates.length]; saveSettings();
  // restart the current sentence at the new speed
  if (SAY.on) { const at = SAY.idx; speechSynthesis.cancel(); SAY.paused = false; SAY.idx = at; setTimeout(sayNext, 60); }
  sayButtons();
}

function renderReport() {
  if (SAY.on) sayStop();
  const host = $('#reportBody');
  const r = REP.data;
  if (!host) return;
  if (!r) {
    host.innerHTML = `<section class="card rep-card"><p>${REP.loaded ? 'The mountain report isn\'t available yet. It is pulled from skihood.com each morning.' : 'Loading the mountain report...'}</p>
      <p><a href="https://www.skihood.com/mountain-report" target="_blank" rel="noopener">Open the report on skihood.com</a></p></section>`;
    return;
  }
  const z = r.zones || [];
  const num = (v) => (isNum(v) ? `${v}"` : '-');
  const rows = [['12 hr', 'h12'], ['24 hr', 'h24'], ['48 hr', 'h48'], ['7 day', 'd7'], ['Depth', 'depth'], ['Season', 'season']];
  const snowTbl = z.length ? `<table class="rep-snow">
      <thead><tr><th></th>${z.map((x) => `<th>${esc(x.name.replace('Mid-Mountain', 'Mid').replace('Base Area', 'Base'))}${isNum(x.ft) ? `<small>${x.ft.toLocaleString('en-US')} ft</small>` : ''}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(([lbl, k]) => `<tr><td>${lbl}</td>${z.map((x) => `<td>${num(x[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
  const ageH = (Date.now() - new Date(r.fetched)) / 36e5;
  const stale = r.stale || ageH > 20;
  const terrain = (r.terrain || []).map((t) => `<span class="rep-chip ${/^open/i.test(t.status) ? 'open' : /^closed/i.test(t.status) ? 'closed' : ''}">${esc(t.name)}: ${esc(t.status)}</span>`).join('');
  const sec = (r.sections || []).map((s) => s.title === 'Nordic Center'
    ? `<details class="card rep-card rep-sec"><summary><h2>${esc(s.title)}</h2></summary><div class="rep-text">${cleanHTML(s.html)}</div></details>`
    : `<section class="card rep-card rep-sec"><h2>${esc(s.title)}</h2><div class="rep-text">${cleanHTML(s.html)}</div></section>`).join('');

  host.innerHTML = `
    <section class="card rep-card rep-head">
      <div class="rep-meta">
        <div><h2>Mountain report</h2>
          <div class="small muted">${r.posted ? `Posted ${esc(r.posted)} · ` : ''}pulled ${esc(repTime(r.fetched))}</div></div>
        <div class="rep-size" role="group" aria-label="Text size">
          <button id="repSmaller" aria-label="Smaller text">A<span>-</span></button>
          <button id="repBigger" aria-label="Larger text">A<span>+</span></button>
        </div>
      </div>
      ${canSpeak() && (r.today || r.report) ? `<div class="rep-say">
        <button id="repListen" class="rep-say-go" aria-pressed="false"><svg class="ico-play" viewBox="0 0 24 24" width="20" height="20"><path d="M7 5v14l12-7z" fill="currentColor"/></svg><svg class="ico-pause" viewBox="0 0 24 24" width="20" height="20" style="display:none"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg><span>Listen</span></button>
        <button id="repStop" class="rep-btn" hidden aria-label="Stop reading">Stop</button>
        <button id="repRate" class="rep-btn" aria-label="Reading speed">1x</button>
      </div>` : ''}
      ${stale ? '<p class="rep-stale">This is not this morning\'s report. The newest copy could not be pulled yet.</p>' : ''}
      ${r.today ? `<div class="rep-text rep-today">${cleanHTML(r.today)}</div>` : ''}
    </section>
    <section class="card rep-card rep-stake">
      <div class="rep-meta"><h2>Snow stake</h2><button id="repStakeRefresh" class="rep-btn">Refresh</button></div>
      <a id="repStakeLink" href="#" target="_blank" rel="noopener"><img id="repStake" alt="Snow stake camera at Mt. Hood Meadows" width="1920" height="1080"></a>
      <p class="small muted rep-note" id="repStakeNote"></p>
    </section>
    ${snowTbl ? `<section class="card rep-card"><h2>Reported snow</h2>${snowTbl}<p class="small muted rep-note">Numbers as reported by the resort. Not the same as this app's SNOTEL-based numbers.</p></section>` : ''}
    ${r.report ? `<section class="card rep-card"><h2>Weather report</h2><div class="rep-text rep-narr">${cleanHTML(r.report)}</div></section>` : ''}
    ${terrain ? `<section class="card rep-card"><h2>Terrain gates</h2><div class="rep-chips">${terrain}</div></section>` : ''}
    ${sec}
    <p class="small muted rep-src">From Mt. Hood Meadows' conditions report. <a href="${esc(r.source)}" target="_blank" rel="noopener">Open on skihood.com</a>. Pinch to zoom, or use A- / A+.</p>`;
  $('#repSmaller').addEventListener('click', () => setRepSize(-1));
  $('#repBigger').addEventListener('click', () => setRepSize(1));
  $('#repStakeRefresh').addEventListener('click', () => loadStake(true));
  if ($('#repListen')) {
    $('#repListen').addEventListener('click', sayToggle);
    $('#repStop').addEventListener('click', sayStop);
    $('#repRate').addEventListener('click', sayCycleRate);
    sayButtons();
  }
  setRepSize(0);
  loadStake(false);
}

async function loadReport() {
  try {
    const res = await fetch('data/report.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const next = await res.json();
    const same = REP.data && next && REP.data.hash === next.hash && REP.data.fetched === next.fetched;
    REP.data = next;
    if (same && REP.loaded) return;
  } catch (e) { /* keep what we had */ }
  REP.loaded = true;
  if (REP.open) renderReport();
}

function openReport() {
  REP.open = true;
  document.body.classList.add('report-mode');
  $('#viewReport').hidden = false;
  document.querySelectorAll('#tabBar [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === 'report'));
  renderReport();
  window.scrollTo({ top: 0 });
  loadReport();
}
function closeReport() {
  if (!REP.open) return;
  REP.open = false;
  sayStop();
  document.body.classList.remove('report-mode');
  $('#viewReport').hidden = true;
  document.querySelectorAll('#tabBar [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === 'forecast'));
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    loadReport();
    // reload when the app comes back to the front (iOS keeps PWAs alive overnight)
    document.addEventListener('visibilitychange', () => { if (!document.hidden && REP.open) { loadReport(); loadStake(false); } });
  });
}
