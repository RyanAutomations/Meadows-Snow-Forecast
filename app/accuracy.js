'use strict';
/* Forecast accuracy card (v1.7.0): reads data/audit.json, written daily by the audit job (audit/audit.mjs).
   Loaded after app.js; uses its helpers ($, esc, isNum, badge-style tiers). Spec: PROJECT_SPEC.md section 19. */

const ACC = { data: null };

function accTier(r) {
  if (!isNum(r)) return 'trend';
  if (r >= 85) return 'high'; if (r >= 70) return 'med'; if (r >= 50) return 'low'; return 'trend';
}
function accTile(label, h, sub) {
  if (!h || !h.n) return `<div class="acc-tile"><div class="lbl">${label}</div><div class="acc-val muted">-</div><div class="acc-sub">Collecting</div></div>`;
  return `<div class="acc-tile"><div class="lbl">${label}</div>
    <div class="acc-val acc-${accTier(h.rating)}">${h.rating}<span>/100</span></div>
    <div class="acc-sub">${sub || `${h.n} forecasts`}</div></div>`;
}
const signed = (v) => (isNum(v) ? `${v > 0 ? '+' : ''}${v.toFixed(1)}"` : '-');
const accIn = (v) => (isNum(v) ? (v < 0.25 ? '0' : v < 1 ? v.toFixed(1) : String(Math.round(v))) + '"' : '-');

function renderAccuracy() {
  const card = $('#accCard');
  const r = ACC.data;
  if (!card) return;
  if (!r) { card.hidden = true; return; }
  card.hidden = false;
  const h = r.headline || {}, sh = r.stormHeadline || {};
  $('#accSummary').textContent = h.d1to3 && h.d1to3.n
    ? `Days 1-3: ${h.d1to3.rating}/100 · ${r.daysScored} days scored`
    : 'Collecting the first results';

  const z = `${r.zoneElevFt.toLocaleString('en-US')} ft`;
  const s = r.season;
  const seasonLine = s && s.days
    ? `Day-before forecasts added up to <b>${Math.round(s.forecastIn)}"</b> vs <b>${Math.round(s.actualIn)}"</b> measured over ${s.days} days${s.forecastIn > s.actualIn * 1.15 ? ' (forecasts ran high)' : s.forecastIn < s.actualIn * 0.85 ? ' (forecasts ran low)' : ' (close)'}.`
    : '';
  const rows = (r.buckets || []).map((b) => `<tr>
      <td>${b.leads === '1' ? '1 day' : `${b.leads} days`}</td>
      <td class="acc-${accTier(b.rating)}">${b.n ? b.rating : '-'}</td>
      <td>${b.n ? accIn(b.mae) : '-'}</td>
      <td>${b.n ? signed(b.bias) : '-'}</td>
      <td>${b.n ? `${b.hitRate}%` : '-'}</td>
      <td class="muted">${b.n || 0}</td></tr>`).join('');
  const cal = r.calibration || {};
  const calLine = ['High', 'Medium', 'Low', 'Trend'].filter((t) => cal[t]).map((t) => `${t} ${cal[t].rating}/100 <span class="muted">(${cal[t].n})</span>`).join(' · ');
  const recent = (r.recent || []).slice(0, 14).map((d) => {
    const dt = new Date(d.date + 'T12:00:00');
    return `<tr><td>${dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</td>
      <td><b>${accIn(d.actual)}</b></td><td>${accIn(d.f1)}</td><td>${accIn(d.f3)}</td><td>${accIn(d.f7)}</td></tr>`;
  }).join('');
  const fromApp = h.d1to3 ? h.d1to3.fromApp : 0;
  const updated = r.generated ? new Date(r.generated).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

  $('#accBody').innerHTML = `
    <p class="acc-lead">How this app's snow forecasts for the Base zone (main lodge, ${z}) compare with snow measured at the USDA SNOTEL sensor at ${r.station.elevFt.toLocaleString('en-US')} ft, every day since ${new Date(r.seasonStart + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.</p>
    <div class="acc-tiles">${accTile('Days 1-3', h.d1to3)}${accTile('Days 4-7', h.d4to7)}${accTile('Days 8-15', h.d8to15)}</div>
    <div class="acc-tiles storm">${accTile('Storm days 1-3', sh.d1to3)}${accTile('Storm days 4-7', sh.d4to7)}${accTile('Storm days 8-15', sh.d8to15)}</div>
    <p class="small muted acc-note">Storm days = 1"+ forecast or measured. Dry days are easy to call, so this is the tougher test.</p>
    ${seasonLine ? `<p class="acc-season">${seasonLine}</p>` : ''}
    <h3>By days ahead</h3>
    <table class="acc-table"><thead><tr><th>Ahead</th><th>Rating</th><th>Avg miss</th><th>Bias</th><th>Snow/no-snow right</th><th>n</th></tr></thead><tbody>${rows}</tbody></table>
    ${calLine ? `<h3>Does confidence mean anything?</h3><p class="acc-cal">${calLine}</p><p class="small muted acc-note">Rating of forecasts by the confidence the app gave them. High should score best.</p>` : ''}
    <h3>Last 14 days</h3>
    <table class="acc-table recent"><thead><tr><th>Day</th><th>Measured</th><th>1 day before</th><th>3 days</th><th>7 days</th></tr></thead><tbody>${recent}</tbody></table>
    <h3>How it's scored</h3>
    <p class="small acc-method">Each forecast gets a 0-100 score: 40% for getting snow vs. no snow right (1" cutoff), 30% for the measured amount landing inside the forecast range (±1"), 30% for how close the amount was (miss divided by the storm size, at least 4"). Ratings average those scores. Bias is forecast minus measured: positive means the app ran high.</p>
    <p class="small muted acc-method"><b>Limits:</b> SNOTEL measures snow depth gained at one spot, which reads lower than new snowfall, especially early season on warm ground and as snow settles. ${fromApp ? `${fromApp} of the days 1-3 forecasts are this app's own saved forecasts; the rest` : 'Until the app\'s own daily saved forecasts build up, results'} are rebuilt from the four weather models' archived forecasts, which drive most of the app's first week. Updated daily${updated ? `, last ${updated}` : ''}.</p>`;
}

async function loadAccuracy() {
  try {
    const res = await fetch('data/audit.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    ACC.data = await res.json();
  } catch (e) { ACC.data = null; }
  renderAccuracy();
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', loadAccuracy);
