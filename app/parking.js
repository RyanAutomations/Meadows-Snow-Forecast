'use strict';
/* Parking tab (v1.11.0): current status of each Mt. Hood Meadows lot and when lots filled, last 14 days.
   data/parking.json is built at deploy time by parking/parking.mjs from a log it keeps in the repo.
   Loaded after app.js; uses its helpers ($, esc, state). Spec: PROJECT_SPEC.md section 21. */

const PK = { data: null, open: false, loaded: false };
const PK_SHOW = ['main', 'sunrise', 'hrm', 'twilight'];            // lots in the history (owner's list)
const PK_COLOR = { main: '#f472b6', sunrise: '#fbbf24', hrm: '#7dd3fc', twilight: '#a78bfa', nordic: '#94a3b8' };

const pkTime = (hm) => { if (!hm) return ''; const [h, m] = hm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const pkMin = (hm) => (hm ? +hm.slice(0, 2) * 60 + +hm.slice(3) : null);
const pkDay = (date, fmt) => new Date(date + 'T12:00:00').toLocaleDateString('en-US', fmt);
function pkSince(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const t = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return sameDay ? `since ${t}` : `since ${d.toLocaleDateString('en-US', { weekday: 'short' })} ${t}`;
}

// Dot chart: one column per day, time of day down the side (earlier = higher)
function pkChart(days) {
  const W = 360, H = 210, L = 46, R = 8, T = 10, B = 34;
  const fills = days.flatMap((d) => PK_SHOW.map((k) => pkMin(d.lots[k] && d.lots[k].filled))).filter((v) => v != null);
  let lo = 7 * 60, hi = 13 * 60;
  if (fills.length) { lo = Math.min(lo, Math.floor((Math.min(...fills) - 15) / 60) * 60); hi = Math.max(hi, Math.ceil((Math.max(...fills) + 15) / 60) * 60); }
  const n = days.length, cw = (W - L - R) / n;
  const x = (i) => L + cw * (i + 0.5);
  const y = (m) => T + (H - T - B - 16) * (m - lo) / (hi - lo);
  const noFillY = H - B - 4;
  let g = '';
  for (let m = lo; m <= hi; m += 60) {
    g += `<line x1="${L}" x2="${W - R}" y1="${y(m)}" y2="${y(m)}" class="pk-grid"/><text x="${L - 6}" y="${y(m) + 4}" class="pk-ax" text-anchor="end">${pkTime(`${String(m / 60).padStart(2, '0')}:00`).replace(':00', '')}</text>`;
  }
  g += `<text x="${L - 6}" y="${noFillY + 4}" class="pk-ax" text-anchor="end">none</text>`;
  days.forEach((d, i) => {
    const wk = pkDay(d.date, { weekday: 'narrow' }), dn = pkDay(d.date, { day: 'numeric' });
    const we = [0, 6].includes(new Date(d.date + 'T12:00:00').getDay());
    if (we) g += `<rect x="${L + cw * i}" y="${T}" width="${cw}" height="${H - T - B}" class="pk-we"/>`;
    g += `<text x="${x(i)}" y="${H - B + 16}" class="pk-ax" text-anchor="middle">${wk}</text><text x="${x(i)}" y="${H - B + 29}" class="pk-ax pk-dn" text-anchor="middle">${dn}</text>`;
    if (!d.tracked) { g += `<text x="${x(i)}" y="${noFillY + 4}" class="pk-ax pk-nd" text-anchor="middle">·</text>`; return; }
    let any = false;
    PK_SHOW.forEach((k, j) => {
      const m = pkMin(d.lots[k] && d.lots[k].filled);
      if (m == null) return;
      any = true;
      const off = (j - 1.5) * 3;   // nudge so same-time dots don't hide each other
      g += `<circle cx="${x(i) + off}" cy="${y(m)}" r="5.5" fill="${PK_COLOR[k]}" stroke="#0b1220" stroke-width="1.5"><title>${esc(k)} ${pkTime(d.lots[k].filled)}</title></circle>`;
    });
    if (!any) g += `<circle cx="${x(i)}" cy="${noFillY}" r="4" class="pk-none"/>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" class="pk-chart" role="img" aria-label="Time each lot filled, last ${n} days">${g}</svg>`;
}

function renderParking() {
  const host = $('#parkingBody');
  if (!host) return;
  const p = PK.data;
  if (!p) {
    host.innerHTML = `<section class="card rep-card"><p>${PK.loaded ? 'Parking status isn\'t available yet.' : 'Loading parking...'}</p></section>`;
    return;
  }
  const names = Object.fromEntries((p.lots || []).map((l) => [l.key, l.short]));
  const now = (p.current || []).map((c) => `<div class="pk-row">
      <span class="pk-dot" style="background:${PK_COLOR[c.key] || '#94a3b8'}"></span>
      <span class="pk-name">${esc(c.name)}</span>
      <span class="pk-chip ${c.label === 'Full' ? 'full' : c.label === 'Open' ? 'open' : ''}">${esc(c.label)}</span>
      <span class="pk-since small muted">${esc(pkSince(c.since))}</span>
      ${c.msg ? `<span class="pk-msg small">${esc(c.msg)}</span>` : ''}</div>`).join('');
  const days = p.days || [];
  const st = p.stats || {};
  const statLine = (k) => {
    const s = st[k];
    if (!s || !s.tracked) return '';
    return `<li><b style="color:${PK_COLOR[k]}">${esc(names[k] || k)}</b> filled ${s.filled} of ${s.tracked} day${s.tracked === 1 ? '' : 's'}${s.filled ? ` · avg ${pkTime(s.avg)} · earliest ${pkTime(s.earliest)}` : ''}</li>`;
  };
  const rows = [...days].reverse().map((d) => `<tr class="${d.tracked ? '' : 'pk-untracked'}">
      <td>${pkDay(d.date, { weekday: 'short' })} ${pkDay(d.date, { month: 'numeric', day: 'numeric' })}</td>
      ${PK_SHOW.map((k) => { const l = d.lots[k] || {}; return `<td>${!d.tracked ? '' : l.filled ? `<b style="color:${PK_COLOR[k]}">${pkTime(l.filled)}</b>${l.reopened ? `<small>open ${pkTime(l.reopened)}</small>` : ''}` : '<span class="muted">-</span>'}</td>`; }).join('')}</tr>`).join('');
  const checked = p.fetched ? new Date(p.fetched).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null;
  const since = p.firstTracked ? pkDay(p.firstTracked, { month: 'short', day: 'numeric' }) : '';

  host.innerHTML = `
    <section class="card rep-card">
      <div class="rep-meta"><h2 class="pk-h">Lots right now</h2><span class="small muted">${checked ? `Checked ${esc(checked)}` : ''}</span></div>
      <div class="pk-now">${now || '<p class="muted">No status yet.</p>'}</div>
    </section>
    <section class="card rep-card">
      <h2>When lots filled · last ${days.length} days</h2>
      ${pkChart(days)}
      <div class="pk-legend">${PK_SHOW.map((k) => `<span><i style="background:${PK_COLOR[k]}"></i>${esc(names[k] || k)}</span>`).join('')}<span><i class="pk-none-i"></i>Didn't fill</span></div>
      <ul class="pk-stats">${PK_SHOW.map(statLine).join('')}</ul>
    </section>
    <section class="card rep-card">
      <h2>Day by day</h2>
      <table class="pk-table"><thead><tr><th>Day</th>${PK_SHOW.map((k) => `<th>${esc(names[k] || k)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>
      <p class="small muted rep-note">Times are when the resort marked the lot full (Closed). "open" is when it reopened. Shaded columns in the chart are weekends.</p>
    </section>
    <p class="small muted rep-src">The resort only publishes each lot's current status, so this app logs every change. History starts ${esc(since)}. Source: <a href="https://www.skihood.com/mountain-report" target="_blank" rel="noopener noreferrer">skihood.com</a>.</p>`;
}

async function loadParking() {
  try {
    const res = await fetch('data/parking.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    PK.data = await res.json();
  } catch (e) { /* keep what we had */ }
  PK.loaded = true;
  if (PK.open) renderParking();
}

function openParking() {
  PK.open = true;
  document.body.classList.add('parking-mode');
  $('#viewParking').hidden = false;
  document.querySelectorAll('#tabBar [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === 'parking'));
  renderParking();
  window.scrollTo({ top: 0 });
  loadParking();
}
function closeParking() {
  if (!PK.open) return;
  PK.open = false;
  document.body.classList.remove('parking-mode');
  $('#viewParking').hidden = true;
  document.querySelectorAll('#tabBar [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === 'forecast'));
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    loadParking();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && PK.open) loadParking(); });
  });
}
