'use strict';
/* Report tab (v1.9.0): Mt. Hood Meadows' morning conditions report in large, dark, zoomable text,
   plus a live snow stake still. data/report.json is written by report/fetch-report.mjs during deploy.
   Loaded after app.js; uses its helpers ($, esc, isNum, state, saveSettings). Spec: PROJECT_SPEC.md section 20. */

const REP = { data: null, open: false, loaded: false, sizes: [16, 18, 20, 23, 26, 30], stakeAt: 0 };
// Official Mt. Hood Meadows pages. Same values as SRC in report/fetch-report.mjs, which also ships them in
// report.json (`links`); these are only used if an older report.json has no `links`. tests/report.test.mjs checks they match.
const OFFICIAL = { report: 'https://www.skihood.com/mountain-report', cams: 'https://www.skihood.com/mountain-report/mountain-cams', site: 'https://www.skihood.com/' };
const offLink = (k) => { const l = REP.data && REP.data.links && REP.data.links[k]; return /^https:\/\/(www\.)?skihood\.com\//.test(l || '') ? l : OFFICIAL[k]; };
const EXT = 'target="_blank" rel="noopener noreferrer"';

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
      if (safeLink) { el.setAttribute('href', href); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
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

// ---- Read aloud (v1.12.0) ----
// Main path: a recorded MP3 of the report (made at deploy time by report/tts/tts.mjs with the Kokoro voice model)
// played through a normal <audio> element, so iOS treats it as media: it plays with the Silent switch on and
// can't stall silently. Fallback: the phone's built-in voice (Web Speech API) when there's no recording or it fails.
const PLAY = { mode: null, loading: false, audio: null, failedHash: null, note: '', rates: [1, 1.25, 1.5], els: [] };
const SAY = { on: false, paused: false, queue: [], idx: 0 };
const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
const playRate = () => (PLAY.rates.includes(state.settings.reportRate) ? state.settings.reportRate : 1);
const recAudio = () => { const a = REP.data && REP.data.audio; return a && a.src && PLAY.failedHash !== a.hash ? a : null; };
const mmss = (s) => (isFinite(s) && s >= 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '-:--');

// Make report shorthand sound right: "5:12AM:" -> "5:12 AM.", "9am-4pm" -> "9 AM to 4 PM" (phone voice only)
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
// Paragraphs in reading order; the recording's segment `p` indexes this same list
function readEls() {
  return [...document.querySelectorAll('#viewReport .rep-today p, #viewReport .rep-today, #viewReport .rep-narr p')]
    .filter((el) => !el.querySelector('p') && el.textContent.trim());
}
// Phone-voice fallback: prefer Enhanced / Premium US English female voices (iOS), then other female voices
const FEMALE = /^(Samantha|Ava|Allison|Susan|Zoe|Nicky|Joelle|Noelle|Siri Female|Karen|Moira|Tessa|Serena|Kate|Martha|Catherine)\b/i;
function pickVoice() {
  const all = speechSynthesis.getVoices();
  const us = all.filter((v) => /^en[-_]US/i.test(v.lang)), en = all.filter((v) => /^en/i.test(v.lang));
  const hq = (v) => /premium|enhanced/i.test(v.name);
  return us.find((v) => hq(v) && FEMALE.test(v.name)) || en.find((v) => hq(v) && FEMALE.test(v.name))
    || us.find((v) => FEMALE.test(v.name)) || us.find(hq) || en.find((v) => FEMALE.test(v.name)) || us.find((v) => v.localService) || us[0] || en[0] || null;
}

function playUI() {
  const go = $('#repListen');
  if (!go) return;
  const a = PLAY.audio, rec = recAudio();
  const playing = PLAY.mode === 'audio' ? a && !a.paused && !PLAY.loading : PLAY.mode === 'speech' ? SAY.on && !SAY.paused : false;
  const paused = PLAY.mode === 'audio' ? a && a.paused : PLAY.mode === 'speech' ? SAY.paused : false;
  go.querySelector('span').textContent = PLAY.loading ? 'Loading...' : !PLAY.mode ? 'Listen' : paused ? 'Resume' : 'Pause';
  go.querySelector('.ico-play').style.display = playing ? 'none' : '';
  go.querySelector('.ico-pause').style.display = playing ? '' : 'none';
  go.setAttribute('aria-pressed', String(!!playing));
  go.setAttribute('aria-busy', String(PLAY.loading));
  $('#repStop').hidden = !PLAY.mode;
  $('#repRate').textContent = `${playRate()}x`;
  const t = $('#repTime'), bar = $('#repBar');
  if (t) {
    const dur = PLAY.mode === 'audio' && a && isFinite(a.duration) ? a.duration : rec ? rec.duration : null;
    const cur = PLAY.mode === 'audio' && a ? a.currentTime : 0;
    t.textContent = PLAY.note || (PLAY.mode === 'speech' ? "Phone voice" : rec ? `${PLAY.mode ? mmss(cur) + ' / ' : ''}${mmss(dur)} · recorded voice` : canSpeak() ? 'Phone voice' : '');
    t.classList.toggle('rep-err', !!PLAY.note);
    if (bar) bar.style.width = `${dur ? Math.min(100, 100 * cur / dur) : 0}%`;
  }
}
function markPara(el) {
  if (el && el.classList.contains('rep-saying')) return;
  document.querySelectorAll('.rep-saying').forEach((x) => x.classList.remove('rep-saying'));
  if (!el) return;
  el.classList.add('rep-saying');
  const r = el.getBoundingClientRect();
  if (r.top < 70 || r.bottom > window.innerHeight - 90) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
// Highlight the paragraph being heard. Uses the recording's timings; if the page's paragraphs don't line up
// with the recording, falls back to spreading time across paragraphs by text length.
function syncHighlight() {
  const a = PLAY.audio, rec = REP.data && REP.data.audio;
  if (PLAY.mode !== 'audio' || !a || !rec || !REP.open) return;
  if (!PLAY.els.length || !PLAY.els[0].isConnected) PLAY.els = readEls();
  const els = PLAY.els, t = a.currentTime;
  let el = null;
  if (rec.segments && rec.paras === els.length) {
    let seg = null;
    for (const s of rec.segments) { if (s.start <= t + 0.05) seg = s; else break; }
    el = seg ? els[seg.p] : null;
  } else if (els.length && isFinite(a.duration) && a.duration > 0) {
    const lens = els.map((e) => e.textContent.length), total = lens.reduce((x, y) => x + y, 0);
    let acc = 0; const target = total * t / a.duration;
    el = els.find((e, i) => (acc += lens[i]) >= target) || els[els.length - 1];
  }
  markPara(el);
}

function getAudio() {
  if (PLAY.audio) return PLAY.audio;
  const a = new Audio();
  a.preload = 'none';
  a.setAttribute('playsinline', '');
  a.addEventListener('waiting', () => { if (PLAY.mode === 'audio') { PLAY.loading = true; playUI(); } });
  a.addEventListener('playing', () => { PLAY.loading = false; playUI(); });
  a.addEventListener('pause', () => { PLAY.loading = false; playUI(); });
  a.addEventListener('timeupdate', () => { syncHighlight(); playUI(); });
  a.addEventListener('ratechange', playUI);
  a.addEventListener('ended', () => playStop());
  a.addEventListener('error', () => audioFailed(a.error));
  PLAY.audio = a;
  return a;
}
function audioFailed(err) {
  if (PLAY.mode !== 'audio') return;
  if (err && err.name === 'AbortError') return;          // a pause interrupted play(); not a failure
  const rec = REP.data && REP.data.audio;
  PLAY.failedHash = rec ? rec.hash : 'x';
  PLAY.mode = null; PLAY.loading = false;
  try { PLAY.audio.pause(); PLAY.audio.removeAttribute('src'); PLAY.audio.load(); } catch (e) { /* ignore */ }
  markPara(null);
  PLAY.note = canSpeak() ? "Couldn't play the recording. Tap Listen for the phone's voice." : "Couldn't play the recording.";
  playUI();
}
function mediaSession() {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: 'Mountain report', artist: 'Mt. Hood Meadows', album: 'Meadows Snow' });
    navigator.mediaSession.setActionHandler('play', () => PLAY.audio && PLAY.audio.play().catch(audioFailed));
    navigator.mediaSession.setActionHandler('pause', () => PLAY.audio && PLAY.audio.pause());
    navigator.mediaSession.setActionHandler('stop', () => playStop());
  } catch (e) { /* older iOS */ }
}
// Must run inside the tap handler: iOS only lets media start from a user gesture.
function startAudio(rec) {
  if ('audioSession' in navigator) { try { navigator.audioSession.type = 'playback'; } catch (e) { /* not supported */ } }
  const a = getAudio();
  if (a.dataset.src !== rec.src) { a.src = rec.src; a.dataset.src = rec.src; }
  a.defaultPlaybackRate = a.playbackRate = playRate();
  PLAY.mode = 'audio'; PLAY.loading = true; PLAY.note = ''; PLAY.els = readEls();
  playUI();
  const p = a.play();
  if (p && p.catch) p.catch(audioFailed);
  mediaSession();
}

// ---- phone-voice fallback ----
function sayNext() {
  if (!SAY.on) return;
  if (SAY.idx >= SAY.queue.length) { playStop(); return; }
  const item = SAY.queue[SAY.idx];
  const u = new SpeechSynthesisUtterance(item.text);
  const v = pickVoice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
  u.rate = playRate();
  u.onstart = () => markPara(item.el);
  u.onend = () => { if (SAY.on && SAY.queue[SAY.idx] === item) { SAY.idx++; sayNext(); } };
  u.onerror = (e) => { if (e.error !== 'interrupted' && e.error !== 'canceled') { SAY.idx++; sayNext(); } };
  speechSynthesis.speak(u);
}
// One utterance per sentence: keeps iOS from cutting off long text, and lets pause / speed changes land quickly.
function sayStart() {
  const els = readEls();
  SAY.queue = [];
  const firstNarr = els.findIndex((x) => x.closest('.rep-narr'));
  els.forEach((el, i) => {
    if (i === firstNarr) SAY.queue.push({ el, text: 'Weather report.' });
    for (const t of sentences(speakable(el.textContent))) SAY.queue.push({ el, text: t });
  });
  if (!SAY.queue.length) return;
  speechSynthesis.cancel();
  SAY.on = true; SAY.paused = false; SAY.idx = 0;
  PLAY.mode = 'speech'; PLAY.note = '';
  playUI(); sayNext();
}

// ---- controls ----
function playToggle() {
  if (PLAY.mode === 'audio') {
    const a = PLAY.audio;
    if (a.paused) {
      if ('audioSession' in navigator) { try { navigator.audioSession.type = 'playback'; } catch (e) { /* */ } }
      PLAY.loading = true; playUI();
      const p = a.play(); if (p && p.catch) p.catch(audioFailed);
    } else a.pause();
    return;
  }
  if (PLAY.mode === 'speech') {
    if (SAY.paused) { SAY.paused = false; speechSynthesis.resume(); } else { SAY.paused = true; speechSynthesis.pause(); }
    playUI();
    return;
  }
  const rec = recAudio();
  if (rec) startAudio(rec);
  else if (canSpeak()) sayStart();
}
function playStop() {
  if (PLAY.audio) { PLAY.audio.pause(); try { PLAY.audio.currentTime = 0; } catch (e) { /* not loaded yet */ } }
  if (SAY.on || PLAY.mode === 'speech') { SAY.on = false; SAY.paused = false; SAY.queue = []; SAY.idx = 0; if (canSpeak()) speechSynthesis.cancel(); }
  PLAY.mode = null; PLAY.loading = false;
  markPara(null); playUI();
}
function playCycleRate() {
  const i = PLAY.rates.indexOf(playRate());
  state.settings.reportRate = PLAY.rates[(i + 1) % PLAY.rates.length]; saveSettings();
  if (PLAY.mode === 'audio' && PLAY.audio) PLAY.audio.defaultPlaybackRate = PLAY.audio.playbackRate = playRate();
  // phone voice: restart the current sentence at the new speed
  if (PLAY.mode === 'speech' && SAY.on) { const at = SAY.idx; speechSynthesis.cancel(); SAY.paused = false; SAY.idx = at; setTimeout(sayNext, 60); }
  playUI();
}

function renderReport() {
  // The recording keeps playing across redraws and tabs; the phone voice is tied to the page, so stop it.
  if (PLAY.mode === 'speech') playStop();
  const host = $('#reportBody');
  const r = REP.data;
  if (!host) return;
  if (!r) {
    host.innerHTML = `<section class="card rep-card"><p>${REP.loaded ? 'The mountain report isn\'t available yet. It is pulled from skihood.com each morning.' : 'Loading the mountain report...'}</p>
      <p><a href="${esc(offLink('report'))}" ${EXT}>Open the official report on skihood.com</a></p></section>`;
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
      ${(r.audio || canSpeak()) && (r.today || r.report) ? `<div class="rep-say">
        <button id="repListen" class="rep-say-go" aria-pressed="false"><svg class="ico-play" viewBox="0 0 24 24" width="20" height="20"><path d="M7 5v14l12-7z" fill="currentColor"/></svg><svg class="ico-pause" viewBox="0 0 24 24" width="20" height="20" style="display:none"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg><span>Listen</span></button>
        <button id="repStop" class="rep-btn" hidden aria-label="Stop and go back to the start">Stop</button>
        <button id="repRate" class="rep-btn" aria-label="Playback speed">1x</button>
      </div>
      <div class="rep-prog"><i id="repBar"></i></div>
      <div class="small muted rep-time" id="repTime"></div>` : ''}
      ${stale ? '<p class="rep-stale">This is not this morning\'s report. The newest copy could not be pulled yet.</p>' : ''}
      ${r.today ? `<div class="rep-text rep-today">${cleanHTML(r.today)}</div>` : ''}
      <footer class="rep-credit small muted">Source: <a href="${esc(offLink('report'))}" ${EXT}>Mt. Hood Meadows — Official Mountain Report</a></footer>
    </section>
    <section class="card rep-card rep-stake">
      <div class="rep-meta"><h2>Snow stake</h2><button id="repStakeRefresh" class="rep-btn">Refresh</button></div>
      <a id="repStakeLink" href="#" ${EXT}><img id="repStake" alt="Snow stake camera at Mt. Hood Meadows" width="1920" height="1080"></a>
      <p class="small muted rep-note" id="repStakeNote"></p>
      <footer class="rep-credit small muted">Image © Mt. Hood Meadows — <a href="${esc(offLink('cams'))}" ${EXT}>View live webcam</a></footer>
    </section>
    ${snowTbl ? `<section class="card rep-card"><h2>Reported snow</h2>${snowTbl}<p class="small muted rep-note">Numbers as reported by the resort. Not the same as this app's SNOTEL-based numbers.</p></section>` : ''}
    ${r.report ? `<section class="card rep-card"><h2>Weather report</h2><div class="rep-text rep-narr">${cleanHTML(r.report)}</div></section>` : ''}
    ${terrain ? `<section class="card rep-card"><h2>Terrain gates</h2><div class="rep-chips">${terrain}</div></section>` : ''}
    ${sec}
    <p class="small muted rep-src">Pinch to zoom, or use A- / A+.</p>`;
  $('#repSmaller').addEventListener('click', () => setRepSize(-1));
  $('#repBigger').addEventListener('click', () => setRepSize(1));
  $('#repStakeRefresh').addEventListener('click', () => loadStake(true));
  if ($('#repListen')) {
    $('#repListen').addEventListener('click', playToggle);
    $('#repStop').addEventListener('click', playStop);
    $('#repRate').addEventListener('click', playCycleRate);
    PLAY.els = [];
    playUI(); syncHighlight();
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
  if (PLAY.mode === 'speech') playStop();   // the recording keeps playing; the phone voice stops
  markPara(null);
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
