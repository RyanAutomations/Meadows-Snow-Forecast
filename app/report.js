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

function renderReport() {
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
      ${stale ? '<p class="rep-stale">This is not this morning\'s report. The newest copy could not be pulled yet.</p>' : ''}
      ${r.today ? `<div class="rep-text rep-today">${cleanHTML(r.today)}</div>` : ''}
    </section>
    <section class="card rep-card rep-stake">
      <div class="rep-meta"><h2>Snow stake</h2><button id="repStakeRefresh" class="rep-btn">Refresh</button></div>
      <a id="repStakeLink" href="#" target="_blank" rel="noopener"><img id="repStake" alt="Snow stake camera at Mt. Hood Meadows" width="1920" height="1080"></a>
      <p class="small muted rep-note" id="repStakeNote"></p>
    </section>
    ${snowTbl ? `<section class="card rep-card"><h2>Reported snow</h2>${snowTbl}<p class="small muted rep-note">Numbers as reported by the resort. Not the same as this app's SNOTEL-based numbers.</p></section>` : ''}
    ${r.report ? `<section class="card rep-card"><h2>Weather report</h2><div class="rep-text">${cleanHTML(r.report)}</div></section>` : ''}
    ${terrain ? `<section class="card rep-card"><h2>Terrain gates</h2><div class="rep-chips">${terrain}</div></section>` : ''}
    ${sec}
    <p class="small muted rep-src">From Mt. Hood Meadows' conditions report. <a href="${esc(r.source)}" target="_blank" rel="noopener">Open on skihood.com</a>. Pinch to zoom, or use A- / A+.</p>`;
  $('#repSmaller').addEventListener('click', () => setRepSize(-1));
  $('#repBigger').addEventListener('click', () => setRepSize(1));
  $('#repStakeRefresh').addEventListener('click', () => loadStake(true));
  setRepSize(0);
  loadStake(false);
}

async function loadReport() {
  try {
    const res = await fetch('data/report.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    REP.data = await res.json();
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
