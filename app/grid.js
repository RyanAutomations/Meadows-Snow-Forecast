'use strict';
/* Grid view (v1.5.0): elevation precip bars + forecast matrix out to 30 days.
   Loaded after app.js and uses its globals (state, RESORT, fc helpers, skiScore, startDepth...).
   Spec: PROJECT_SPEC.md section 7.0. Math: ARCHITECTURE.md section 9c. */

const GRID = {
  COL: 52,            // px per AM/PM/night (or 3-hr) column
  COL_DAILY: 46,      // px per day column after the hourly data ends (days 17-30)
  ELEV_PERIOD: 9,     // px per period bar in the elevation grid
  ELEV_DAILY: 14,     // px per day bar in the elevation grid (days 17-30)
  PERIODS: [['AM', 6, 12], ['PM', 12, 18], ['night', 18, 30]],                  // hours from 00:00 of the day; night runs to 6 AM
  THREE_HR: [['6a', 6, 9], ['9a', 9, 12], ['12p', 12, 15], ['3p', 15, 18], ['6p', 18, 21], ['9p', 21, 24], ['12a', 24, 27], ['3a', 27, 30]],
};
const gridState = { expanded: new Set(), bound: false, scrollLeft: 0, sumFrom: 0, sumTo: 3 };
const SUM_DAYS = 15;   // snow total slider: today through day 14

// Per-zone daily snow for the total slider. Day 0 counts only the hours still ahead.
function sumDays(fc, cache) {
  const out = {};
  const days = fc.days.slice(0, SUM_DAYS);
  for (const z of RESORT.zones) {
    out[z.id] = days.map((d) => {
      const zd = d.zones[z.id];
      let f = 1;
      if (d.i === 0 && fc.near && isNum(zd.snow) && zd.snow > 0) {
        const left = nearIdxs(fc, d.date, 0, 24).filter((j) => j >= fc.near.nowIdx);
        const rest = left.length ? scaledSum(fc, z.id, left, 'snow', cache) : 0;
        f = isNum(rest) ? clamp(rest / zd.snow, 0, 1) : 1;
      }
      const v = (x) => (isNum(x) ? Math.max(0, x) * f : 0);
      return { snow: v(zd.snow), lo: v(zd.lo), hi: v(zd.hi), conf: zd.conf, tier: zd.tier };
    });
  }
  return { days, z: out };
}
const sumLbl = (d, short) => {
  if (d.i === 0) return 'Today';
  if (d.i === 1 && !short) return 'Tomorrow';
  const dt = new Date(d.date + 'T12:00:00'), dow = dt.toLocaleDateString('en-US', { weekday: 'short' });
  return short || d.i < 2 ? dow : `${dow} ${dt.getDate()}`;
};
const fmtTot = (v) => (v < 0.5 ? '0' : v < 10 ? v.toFixed(1).replace(/\.0$/, '') : String(Math.round(v)));

function sumCardHTML(S, zid) {
  const n = S.days.length;
  const ticks = S.days.map((d) => `<span>${d.i === 0 ? 'Now' : sumLbl(d, true).slice(0, 2)}</span>`).join('');
  return `<section class="st card" id="sumCard">
      <div class="st-head"><h2>Snow total</h2><span class="small muted" id="sumRange"></span></div>
      <div class="st-zones" id="sumZones">${[...RESORT.zones].reverse().map((z) => `<div class="st-z${z.id === zid ? ' on' : ''}" data-z="${z.id}"><span class="lbl">${z.name}</span><b>-</b><span class="st-r small muted"></span></div>`).join('')}</div>
      <div class="st-slider" style="--n:${n - 1}">
        <div class="st-track"><i id="sumFill"></i></div>
        <input type="range" id="sumFrom" min="0" max="${n - 1}" step="1" value="${gridState.sumFrom}" aria-label="First day">
        <input type="range" id="sumTo" min="0" max="${n - 1}" step="1" value="${gridState.sumTo}" aria-label="Last day">
      </div>
      <div class="st-ticks">${ticks}</div>
      <p class="small muted st-note" id="sumNote"></p>
    </section>`;
}

function bindSumCard(S) {
  const from = $('#sumFrom'), to = $('#sumTo'), n = S.days.length;
  if (!from) return;
  gridState.sumFrom = clamp(gridState.sumFrom, 0, n - 1); gridState.sumTo = clamp(gridState.sumTo, 0, n - 1);
  const update = (moved) => {
    let a = +from.value, b = +to.value;
    if (a > b) { if (moved === from) b = a; else a = b; from.value = a; to.value = b; }
    gridState.sumFrom = a; gridState.sumTo = b;
    // keep the handle that sits on top movable when both are at the same spot
    from.style.zIndex = a === n - 1 ? 4 : 3;
    $('#sumFill').style.left = `${100 * a / (n - 1)}%`;
    $('#sumFill').style.right = `${100 - 100 * b / (n - 1)}%`;
    const da = S.days[a], db = S.days[b];
    const lab = a === b ? (a === 0 ? 'Rest of today' : sumLbl(da)) : `${a === 0 ? 'Now' : sumLbl(da)} through ${sumLbl(db)}`;
    $('#sumRange').textContent = `${lab} · ${b - a + 1} day${b > a ? 's' : ''}`;
    let worst = null;
    for (const z of RESORT.zones) {
      const seg = S.z[z.id].slice(a, b + 1);
      const t = sumOf(seg.map((x) => x.snow)), lo = sumOf(seg.map((x) => x.lo)), hi = sumOf(seg.map((x) => x.hi));
      const el = $(`#sumZones [data-z="${z.id}"]`);
      el.querySelector('b').textContent = `${fmtTot(t)}"`;
      el.querySelector('.st-r').textContent = hi - lo >= 1 ? `${fmtTot(lo)}-${fmtTot(hi)}"` : '';
      for (const x of seg) if (isNum(x.conf) && (!worst || x.conf < worst.conf)) worst = x;
    }
    const tierName = { high: 'High', med: 'Medium', low: 'Low', trend: 'Trend only' };
    $('#sumNote').textContent = worst ? `Range = model spread. Lowest confidence in this span: ${worst.conf}% (${tierName[worst.tier] || worst.tier}).` : '';
  };
  from.addEventListener('input', () => update(from));
  to.addEventListener('input', () => update(to));
  // tap a zone tile to switch the grid zone
  document.querySelectorAll('#sumZones .st-z').forEach((el) => el.addEventListener('click', () => {
    if (el.dataset.z === state.settings.zone) return;
    const btn = document.querySelector(`[data-zone="${el.dataset.z}"]`);
    if (btn) btn.click();
  }));
  update(to);
}

function addDays(date, n) { return new Date(new Date(date + 'T12:00:00Z').getTime() + n * 86400e3).toISOString().slice(0, 10); }
// Hours [h0, h1) counted from 00:00 of `date`; hours >= 24 fall on the next day.
function gridIdxs(fc, date, h0, h1) {
  const out = [];
  for (let h = h0; h < h1; h++) out.push(...nearIdxs(fc, h >= 24 ? addDays(date, 1) : date, h % 24, h % 24 + 1));
  return out;
}
function hasHourly(fc, d) { return fc.near && d.i < NEAR_STORE_DAYS && nearIdxs(fc, d.date, 0, 24).length >= 12; }

// Scale model-median snow so a calendar day adds up to the blended day total used everywhere else.
function dayScale(fc, zid, date, cache) {
  const key = zid + date;
  if (cache[key] !== undefined) return cache[key];
  const d = fc.days.find((x) => x.date === date);
  const s = modelSum(fc.near.zones[zid], nearIdxs(fc, date, 0, 24), 'snow');
  const f = d && isNum(d.zones[zid].snow) && s && s.v > 0.05 ? d.zones[zid].snow / s.v : 1;
  cache[key] = clamp(f, 0.25, 4);
  return cache[key];
}
function scaledSum(fc, zid, idxs, key, cache) {
  const byDate = {};
  for (const j of idxs) (byDate[fc.near.time[j].slice(0, 10)] = byDate[fc.near.time[j].slice(0, 10)] || []).push(j);
  let total = 0, any = false;
  for (const [date, js] of Object.entries(byDate)) {
    const s = modelSum(fc.near.zones[zid], js, key);
    if (s) { total += s.v * (key === 'snow' ? dayScale(fc, zid, date, cache) : 1); any = true; }
  }
  return any ? total : NaN;
}

// Columns for the matrix (and the hourly part of the elevation grid).
function gridColumns(fc) {
  const cols = [], nowIdx = fc.near ? fc.near.nowIdx : 0;
  for (const d of fc.days.slice(0, GRID_DAYS)) {
    if (hasHourly(fc, d)) {
      let defs = gridState.expanded.has(d.i) ? GRID.THREE_HR : GRID.PERIODS;
      if (d.i === 0) defs = [['night', 0, 6], ...defs];   // tail of last night, only shown before 6 AM
      for (const [label, h0, h1] of defs) {
        const idxs = gridIdxs(fc, d.date, h0, h1);
        if (!idxs.length || idxs.every((j) => j < nowIdx)) continue;   // skip periods already over
        cols.push({ type: 'p', d, label, idxs, night: label === 'night' || h0 >= 18 || h0 < 6 });
      }
    } else {
      cols.push({ type: 'd', d, label: 'day' });
    }
  }
  return cols;
}

// Hour-by-hour cumulative base for the selected zone, then day-by-day after the hourly data ends.
function gridBase(fc, zid, cols, cache) {
  const Z = fc.near.zones[zid], st = startDepth(fc, zid);
  const n = fc.near.time.length, out = new Array(n).fill(null);
  let base = st.depth;
  const recent = [];
  for (let j = 0; j < n; j++) {
    if (j < fc.near.nowIdx) { out[j] = base; continue; }
    const date = fc.near.time[j].slice(0, 10);
    const sn = modelSum(Z, [j], 'snow'), sw = modelSum(Z, [j], 'swe'), pr = modelSum(Z, [j], 'p');
    const snow = sn ? sn.v * dayScale(fc, zid, date, cache) : 0;
    const rain = pr && sw ? Math.max(0, pr.v - sw.v) : 0;
    const T = Z.T[j];
    recent.push(snow); if (recent.length > 24) recent.shift();
    const settle = (1 - NEW_SNOW_SETTLE) / 24 * sumOf(recent);
    const melt = isNum(T) && T > 32 ? MELT_DDF * (T - 32) / 24 / PACK_DENSITY : 0;
    base = Math.max(0, base * (1 - PACK_COMPACTION / 24) + snow - settle - melt - rain * RAIN_DEPTH_LOSS);
    out[j] = base;
  }
  // daily continuation for 'd' columns
  let lastIdx = -1; cols.forEach((c) => { if (c.type === 'p') lastIdx = Math.max(lastIdx, ...c.idxs); });
  let b = lastIdx >= 0 ? out[lastIdx] : st.depth;
  const daily = {};
  for (const c of cols) {
    if (c.type !== 'd') continue;
    const z = c.d.zones[zid], nw = isNum(z.snow) ? Math.max(0, z.snow) : 0;
    daily[c.d.i] = b + nw;
    const tm = isNum(z.tMean) ? z.tMean : 28;
    const melt = tm > 32 ? MELT_DDF * (tm - 32) / PACK_DENSITY : 0;
    b = Math.max(0, b * (1 - PACK_COMPACTION) + nw * NEW_SNOW_SETTLE - melt - (isNum(z.rain) ? z.rain * RAIN_DEPTH_LOSS : 0));
  }
  return { hourly: out, daily, start: st };
}

// Stats for one column.
function colStats(fc, zid, c, cache, baseRun) {
  const d = c.d, zd = d.zones[zid];
  if (c.type === 'd') {
    const rain = isNum(zd.rain) ? zd.rain : 0, snow = isNum(zd.snow) ? zd.snow : 0;
    const type = snow >= 0.3 ? (rain >= 0.1 ? 'mix' : 'snow') : rain >= 0.05 ? 'rain' : null;
    return {
      snow, rain, type, swe: isNum(zd.slr) && zd.slr > 0 ? snow / zd.slr : snow / 10, p: rain + snow / 10,
      Tmax: isNum(zd.tHi) ? zd.tHi : zd.tMean, tAvgOnly: !isNum(zd.tHi), feels: NaN, rh: NaN, sust: NaN, gust: zd.gust, dir: NaN, fzl: d.freezingFt, cloud: NaN,
      base: baseRun.daily[d.i], conf: zd.conf, tier: zd.tier, est: true,
    };
  }
  const Z = fc.near.zones[zid], ix = c.idxs;
  const snow = scaledSum(fc, zid, ix, 'snow', cache);
  const swe = scaledSum(fc, zid, ix, 'swe', cache), p = scaledSum(fc, zid, ix, 'p', cache);
  const rain = isNum(p) && isNum(swe) ? Math.max(0, p - swe) : 0;
  const type = !isNum(p) || p < 0.01 ? null : (swe / p >= 0.8 ? 'snow' : swe / p >= 0.2 ? 'mix' : 'rain');
  const sust = mean(ix.map((j) => Z.sust[j]));
  const Tmin = minOf(ix.map((j) => Z.T[j]));
  // wind direction: vector mean of the hourly directions
  let u = 0, v = 0, k = 0;
  for (const j of ix) { const a = Z.wdir && Z.wdir[j]; if (isNum(a)) { u += Math.sin(a * Math.PI / 180); v += Math.cos(a * Math.PI / 180); k++; } }
  const mid = ix[Math.floor(ix.length / 2)];
  const lead = Math.max(0, (mid - fc.near.nowIdx) / 24);
  const conf = confidenceScore(lead, zd.agreement);
  return {
    snow, rain, type, swe, p, Tmax: maxOf(ix.map((j) => Z.T[j])), feels: windChill(Tmin, sust),
    rh: Z.rh ? mean(ix.map((j) => Z.rh[j])) : NaN, sust, gust: maxOf(ix.map((j) => Z.gust[j])),
    dir: k ? (Math.atan2(u, v) * 180 / Math.PI + 360) % 360 : NaN,
    fzl: mean(ix.map((j) => Z.fzl[j])), cloud: Z.cloud ? mean(ix.map((j) => Z.cloud[j])) : NaN,
    base: baseRun.hourly[Math.max(...ix)], conf, tier: tierOf(conf).k, est: false,
  };
}

// ---- Icons (our own simple SVGs) ----
const ICON_PARTS = {
  sun: '<circle cx="12" cy="12" r="4.2" fill="#fcd34d"/><g stroke="#fcd34d" stroke-width="1.6" stroke-linecap="round"><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/></g>',
  moon: '<path d="M15.5 4.5a7.5 7.5 0 1 0 4 12.8A6.2 6.2 0 0 1 15.5 4.5Z" fill="#e2e8f0"/>',
  cloud: (c = '#cbd5e1') => `<path d="M7 18.5h10.2a3.8 3.8 0 0 0 .5-7.6 5.4 5.4 0 0 0-10.4 1.2A3.2 3.2 0 0 0 7 18.5Z" fill="${c}"/>`,
  flakes: (n) => [[8, 21.5], [12, 22.5], [16, 21.5], [10, 24.5], [14, 24.5]].slice(0, n)
    .map(([x, y]) => `<g stroke="#f0f9ff" stroke-width="1.1" stroke-linecap="round"><path d="M${x - 1.3} ${y}h2.6M${x} ${y - 1.3}v2.6"/></g>`).join(''),
  drops: (n) => [[8.5, 21], [12.5, 22.5], [16.5, 21]].slice(0, n)
    .map(([x, y]) => `<path d="M${x} ${y - 2}l-1.1 2.2a1.2 1.2 0 1 0 2.2 0Z" fill="#60a5fa"/>`).join(''),
};
function weatherIcon(s, night) {
  let inner;
  const per6 = s.snow; // inches in the column
  if (s.type === 'snow' && per6 >= 2) inner = ICON_PARTS.cloud('#94a3b8') + ICON_PARTS.flakes(5);
  else if (s.type === 'snow') inner = ICON_PARTS.cloud('#a8b4c6') + ICON_PARTS.flakes(3);
  else if (s.type === 'mix') inner = ICON_PARTS.cloud('#94a3b8') + ICON_PARTS.flakes(2) + '<path d="M16.5 19l-1.1 2.2a1.2 1.2 0 1 0 2.2 0Z" fill="#60a5fa"/>';
  else if (s.type === 'rain') inner = ICON_PARTS.cloud('#8796ab') + ICON_PARTS.drops(3);
  else if (!isNum(s.cloud)) inner = ICON_PARTS.cloud('#64748b');
  else if (s.cloud < 25) inner = night ? ICON_PARTS.moon : ICON_PARTS.sun;
  else if (s.cloud < 70) inner = `<g transform="translate(-3 -3) scale(.8)">${night ? ICON_PARTS.moon : ICON_PARTS.sun}</g>` + ICON_PARTS.cloud();
  else inner = ICON_PARTS.cloud('#94a3b8');
  return `<svg viewBox="0 0 24 27" width="30" height="34" aria-hidden="true">${inner}</svg>`;
}
function windBadge(s) {
  const g = s.gust, w = isNum(s.sust) ? s.sust : g;
  if (!isNum(w)) return '<span class="gw-none">-</span>';
  const A = state.settings.windAmber, R = state.settings.windRed;
  const cls = !isNum(g) ? 'w0' : g >= R ? 'w4' : g >= A ? 'w3' : g >= A - 5 ? 'w2' : g >= 15 ? 'w1' : 'w0';
  const arrow = isNum(s.dir)
    ? `<g transform="rotate(${Math.round((s.dir + 180) % 360)} 20 20)"><path d="M20 1.5l4.2 6.2h-8.4Z" class="gw-arrow"/></g>` : '';
  return `<svg viewBox="0 0 40 40" width="40" height="40" class="gw ${cls}" aria-label="Wind ${Math.round(w)} mph, gusts ${isNum(g) ? Math.round(g) : '-'}">
    ${arrow}<circle cx="20" cy="20" r="11.5" class="gw-ring"/><text x="20" y="24.2" text-anchor="middle">${Math.round(w)}</text></svg>`;
}
function tempBg(t) {
  if (!isNum(t)) return '';
  if (t >= 40) return 'tb5'; if (t >= 33) return 'tb4'; if (t >= 28) return 'tb3'; if (t >= 20) return 'tb2'; if (t >= 10) return 'tb1'; return 'tb0';
}
function fmtSnowG(v) {
  if (!isNum(v) || v < 0.05) return '-';
  if (v >= 10) return String(Math.round(v));
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

const GRID_ROWS = [
  ['icon', '', 'gr-icon'],
  ['wind', 'mph', 'gr-wind'],
  ['snow', '<svg viewBox="0 0 24 24" width="16" height="16" class="li-snow"><path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>in', 'gr-snow'],
  ['base', '<svg viewBox="0 0 24 24" width="16" height="16" class="li-base"><path d="M2 20 9 9l4 5 3-4 6 10Z" fill="currentColor" opacity=".45"/><path d="M2 20h20" stroke="currentColor" stroke-width="2"/><path d="m7.6 11.3 1.4-2.3 2.3 2.9" stroke="#fff" stroke-width="1.6" fill="none"/></svg>Base', 'gr-base'],
  ['conf', '<svg viewBox="0 0 24 24" width="16" height="16" class="li-conf"><path d="M12 2 4 5v6c0 5 3.4 8.8 8 11 4.6-2.2 8-6 8-11V5Z" fill="currentColor" opacity=".3"/><path d="m8 12 3 3 5-6" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>Conf', 'gr-conf'],
  ['rain', '<svg viewBox="0 0 24 24" width="14" height="14" class="li-rain"><path d="M12 3 6.5 12a5.5 5.5 0 1 0 11 0Z" fill="currentColor"/></svg>in', 'gr-rain'],
  ['max', 'Max °F', 'gr-temp'],
  ['feels', 'Feels °F', 'gr-temp'],
  ['rh', 'Humid %', 'gr-sm'],
  ['fzl', 'Freeze ft', 'gr-sm'],
];

function renderGrid(fc) {
  const host = $('#gridBody');
  if (!fc.near) { host.innerHTML = '<div class="status warn">Hourly model data didn\'t load, so the grid isn\'t available. Try refresh.</div>'; return; }
  const zid = state.settings.zone;
  const cache = {};
  const cols = gridColumns(fc);
  const baseRun = gridBase(fc, zid, cols, cache);
  const stats = cols.map((c) => colStats(fc, zid, c, cache, baseRun));
  const w = (c) => (c.type === 'p' ? GRID.COL : GRID.COL_DAILY);

  // --- day groups for headers
  const groups = [];
  cols.forEach((c, k) => {
    const g = groups[groups.length - 1];
    if (g && g.d === c.d) { g.cols.push(k); g.w += w(c); } else groups.push({ d: c.d, cols: [k], w: w(c), type: c.type });
  });
  const dayStart = {}; let x = 0;
  cols.forEach((c) => { if (dayStart[c.d.i] === undefined) dayStart[c.d.i] = x; x += w(c); });
  const totalW = x;

  // --- matrix
  const head = groups.map((g) => {
    const l = dateLabel(g.d.date, g.d.i);
    const dow = new Date(g.d.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' });
    const dnum = new Date(g.d.date + 'T12:00:00').getDate();
    const ski = skiBadge(skiScore(fc, g.d, zid), g.d.i, ' sm');
    const exp = g.type === 'p'
      ? `<button class="gx" data-exp="${g.d.i}" aria-label="${gridState.expanded.has(g.d.i) ? 'Back to AM, PM, night' : 'Show 3-hour columns'} for ${l.md}">${gridState.expanded.has(g.d.i) ? '&#8722;' : '&#8644;'}</button>` : '';
    const narrow = g.w < 100;   // a day with only one column left (e.g. tonight): stack the parts
    return `<div class="gh${g.type === 'd' ? ' daily' : ''}${narrow ? ' narrow' : ''} t-${g.d.zones[zid].tier}" style="width:${g.w}px">
      <div class="gh-d"><b>${g.type === 'd' || narrow ? dow.slice(0, 2) : dow}</b> ${dnum}${narrow ? '' : exp}</div>${narrow ? `<div class="gh-row">${ski}${exp}</div>` : ski}</div>`;
  }).join('');
  const per = cols.map((c, k) => `<div class="gp${c.type === 'd' ? ' daily' : ''}${k && cols[k - 1].d !== c.d ? ' dstart' : ''}" style="width:${w(c)}px">${c.type === 'd' ? 'day' : c.label}</div>`).join('');
  const cell = (k, inner, cls = '') => `<div class="gc${cols[k].type === 'd' ? ' daily' : ''}${k && cols[k - 1].d !== cols[k].d ? ' dstart' : ''} ${cls}" style="width:${w(cols[k])}px">${inner}</div>`;
  const maxSnow = Math.max(4, ...stats.map((s) => (isNum(s.snow) ? s.snow : 0)));
  const rows = {
    icon: stats.map((s, k) => cell(k, weatherIcon(s, cols[k].night))),
    wind: stats.map((s, k) => cell(k, windBadge(s) + (cols[k].type === 'd' && isNum(s.gust) ? '<i class="gw-est">gust</i>' : ''))),
    snow: stats.map((s, k) => cell(k, `<b>${fmtSnowG(s.snow)}</b><i class="gs-bar" style="width:${isNum(s.snow) && s.snow >= 0.05 ? Math.max(6, 100 * s.snow / maxSnow).toFixed(0) : 0}%"></i>`)),
    base: stats.map((s, k) => cell(k, isNum(s.base) ? s.base.toFixed(1) : '-')),
    conf: stats.map((s, k) => cell(k, isNum(s.conf) ? `${s.conf}%` : '-', `t-${s.tier}`)),
    rain: stats.map((s, k) => cell(k, s.rain >= 0.01 ? s.rain.toFixed(2).replace(/^0/, '') : '-')),
    max: stats.map((s, k) => cell(k, isNum(s.Tmax) ? (s.tAvgOnly ? '~' : '') + Math.round(s.Tmax) : '-', tempBg(s.Tmax))),
    feels: stats.map((s, k) => cell(k, isNum(s.feels) ? Math.round(s.feels) : '-', tempBg(s.feels))),
    rh: stats.map((s, k) => cell(k, isNum(s.rh) ? `${Math.round(s.rh)}%` : '-')),
    fzl: stats.map((s, k) => cell(k, isNum(s.fzl) ? Math.round(s.fzl / 10) * 10 : '-')),
  };
  const labels = `<div class="gl-head"><span class="gl-ski">Ski<br>score</span></div><div class="gl-per"></div>` +
    GRID_ROWS.map(([k, lbl, cls]) => `<div class="gl ${cls}">${lbl}</div>`).join('');
  const body = `<div class="g-row g-head" style="width:${totalW}px">${head}</div>
    <div class="g-row g-per" style="width:${totalW}px">${per}</div>` +
    GRID_ROWS.map(([k, , cls]) => `<div class="g-row ${cls}" style="width:${totalW}px">${rows[k].join('')}</div>`).join('');

  // --- elevation precip grid (always all three zones)
  const elevCols = [];
  for (const d of fc.days.slice(0, GRID_DAYS)) {
    if (hasHourly(fc, d)) for (const [lbl, h0, h1] of GRID.PERIODS) elevCols.push({ d, idxs: gridIdxs(fc, d.date, h0, h1), w: GRID.ELEV_PERIOD });
    else elevCols.push({ d, w: GRID.ELEV_DAILY });
  }
  const zonesTop = [...RESORT.zones].reverse();
  const S = sumDays(fc, cache);
  const elevVals = zonesTop.map((z) => elevCols.map((c) => {
    if (c.idxs) {
      const swe = scaledSum(fc, z.id, c.idxs, 'swe', cache), p = scaledSum(fc, z.id, c.idxs, 'p', cache);
      return { swe: isNum(swe) ? swe : 0, rain: isNum(p) && isNum(swe) ? Math.max(0, p - swe) : 0, past: c.idxs.every((j) => j < fc.near.nowIdx) };
    }
    const zd = c.d.zones[z.id], sn = isNum(zd.snow) ? zd.snow : 0;
    return { swe: isNum(zd.slr) && zd.slr > 0 ? sn / zd.slr : sn / 10, rain: isNum(zd.rain) ? zd.rain : 0, past: false, trend: zd.tier === 'trend' };
  }));
  const maxLiq = Math.max(0.25, ...elevVals.flat().map((v) => v.swe + v.rain));
  const eDayX = {}; let ex = 0;
  elevCols.forEach((c) => { if (eDayX[c.d.i] === undefined) eDayX[c.d.i] = { x: ex, w: 0 }; eDayX[c.d.i].w += c.w; ex += c.w; });
  const eW = ex, rowH = 44;
  let es = `<svg width="${eW}" height="${rowH * 3 + 22}" viewBox="0 0 ${eW} ${rowH * 3 + 22}" class="eg-svg">`;
  fc.days.slice(0, GRID_DAYS).forEach((d) => {
    const p = eDayX[d.i]; if (!p) return;
    const dt = new Date(d.date + 'T12:00:00');
    es += `<line x1="${p.x}" x2="${p.x}" y1="18" y2="${18 + rowH * 3}" class="eg-day"/>`;
    if (dt.getDay() === 1 || d.i === 0) es += `<text x="${p.x + 2}" y="12" class="eg-lbl">${d.i === 0 ? 'Today' : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</text>`;
    es += `<rect x="${p.x}" y="18" width="${p.w}" height="${rowH * 3}" fill="transparent" class="eg-hit" data-day="${d.i}"/>`;
  });
  for (let r = 0; r <= 3; r++) es += `<line x1="0" x2="${eW}" y1="${18 + r * rowH}" y2="${18 + r * rowH}" class="eg-row"/>`;
  zonesTop.forEach((z, r) => {
    let cx = 0;
    elevCols.forEach((c, k) => {
      const v = elevVals[r][k];
      const yb = 18 + (r + 1) * rowH - 2, H = rowH - 8, bw = Math.max(3, c.w - 3);
      const hs = H * Math.min(1, v.swe / maxLiq), hr = H * Math.min(1, v.rain / maxLiq);
      const op = v.past ? 0.35 : v.trend ? 0.55 : 1;
      if (hr >= 0.6) es += `<rect x="${cx + 1}" y="${(yb - hr).toFixed(1)}" width="${bw}" height="${hr.toFixed(1)}" class="eg-rain" opacity="${op}"/>`;
      if (hs >= 0.6) es += `<rect x="${cx + 1}" y="${(yb - hr - hs).toFixed(1)}" width="${bw}" height="${hs.toFixed(1)}" class="eg-snow" opacity="${op}"/>`;
      cx += c.w;
    });
  });
  es += `<rect id="egBox" x="0" y="17" width="40" height="${rowH * 3 + 2}" rx="5" class="eg-box"/></svg>`;

  host.innerHTML = `
    <section class="eg card">
      <div class="eg-wrap">
        <div class="eg-labels">${zonesTop.map((z) => `<div><b>${z.elevFt.toLocaleString('en-US')}ft</b><span>${z.name}</span></div>`).join('')}</div>
        <div class="eg-scroll" id="egScroll">${es}</div>
      </div>
      <div class="eg-legend small"><span><i class="eg-sw snow"></i>Snow</span><span><i class="eg-sw rain"></i>Rain</span><span class="muted">Bar = water amount; tap a day to jump</span></div>
    </section>
    ${sumCardHTML(S, zid)}
    <section class="gm card">
      <div class="gm-top small"><span>${zoneById(zid).name} · ${zoneById(zid).elevFt.toLocaleString('en-US')} ft · ${zoneById(zid).where}</span><span class="muted">Base start: ${Math.round(baseRun.start.depth)}" (${{ snotel: 'SNOTEL', override: 'your entry', model: 'model', none: 'not set' }[baseRun.start.src]})</span></div>
      <div class="gm-wrap">
        <div class="gm-labels">${labels}</div>
        <div class="gm-scroll" id="gmScroll">${body}</div>
      </div>
    </section>
    <p class="small muted near-note">AM 6a-12p, PM 12p-6p, night 6p-6a. Tap &#8644; on a day for 3-hour columns, and a score for its breakdown. Days 17-30 are one column per day from the ensembles (trend only; ~ marks a daily average temperature). Base = projected depth at the end of each column.</p>`;

  bindSkiBadges(host);
  bindSumCard(S);
  host.querySelectorAll('[data-exp]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const i = +b.dataset.exp;
    if (gridState.expanded.has(i)) gridState.expanded.delete(i); else gridState.expanded.add(i);
    gridState.scrollLeft = $('#gmScroll').scrollLeft;
    renderGrid(state.fc);
  }));

  // --- scroll sync between matrix and elevation grid
  const gm = $('#gmScroll'), eg = $('#egScroll'), box = $('#egBox');
  const sync = () => {
    const left = gm.scrollLeft, right = left + gm.clientWidth;
    let first = null, last = null;
    for (const g of groups) {
      const gx = dayStart[g.d.i];
      if (gx + g.w > left + 4 && first === null) first = g.d.i;
      if (gx < right - 4) last = g.d.i;
    }
    if (first === null) return;
    const a = eDayX[first], b = eDayX[last] || a;
    box.setAttribute('x', a.x + 0.5); box.setAttribute('width', Math.max(8, b.x + b.w - a.x - 1));
    if (a.x < eg.scrollLeft || b.x + b.w > eg.scrollLeft + eg.clientWidth) eg.scrollLeft = Math.max(0, a.x - 20);
  };
  gm.addEventListener('scroll', sync, { passive: true });
  eg.querySelectorAll('.eg-hit').forEach((r) => r.addEventListener('click', () => {
    const i = +r.dataset.day;
    if (dayStart[i] !== undefined) gm.scrollTo({ left: dayStart[i], behavior: 'smooth' });
  }));
  gm.scrollLeft = gridState.scrollLeft || 0;
  gridState.scrollLeft = 0;
  sync();
}
