// Forecast audit: grades the app's snow forecast for the Base zone (main lodge, 5,366 ft)
// against measured snow at the USDA SNOTEL Mt Hood Test Site (5,380 ft).
// Runs daily in GitHub Actions (.github/workflows/audit.yml). Method: ARCHITECTURE.md section 16.
//
//   node audit/audit.mjs            full run: actuals + reconstructed history + today's snapshot + report
//   node audit/audit.mjs --no-snap  skip today's snapshot (rebuild the report only)
//
// Writes: audit/data/forecasts/<date>.json (one app snapshot per day, never overwritten),
//         audit/data/actuals.json, audit/data/reconstructed.json, app/data/audit.json (read by the app).

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = require(path.join(ROOT, 'app', 'app.js'));

export const CFG = {
  zone: 'base',                 // audited zone: main lodge 5,366 ft, closest to the SNOTEL site
  seasonStart: '2026-11-01',
  maxLead: 15,
  snowDay: 1,                   // inches: a "snow day" for hit/miss
  bigDay: 6,                    // inches: a big day
  bigDayCaught: 3,              // forecast inches that count as catching a big day
  rangeSlack: 1,                // inches of slack on the forecast range
  noiseIn: 2,                   // depth gain this small with no precipitation is sensor noise
  minPrecip: 0.03,              // inches of water that confirm real snowfall
  buckets: [[1, 1], [2, 2], [3, 3], [4, 5], [6, 7], [8, 10], [11, 15]],
  weights: { hit: 0.4, range: 0.3, amount: 0.3 },
  backfillModels: [['ecmwf_ifs', 'ecmwf_ifs025'], ['gfs_seamless'], ['gem_seamless'], ['icon_seamless']],
};
const DATA = path.join(ROOT, 'audit', 'data');
const OUT = path.join(ROOT, 'app', 'data', 'audit.json');
const r2 = (v) => (app.isNum(v) ? Math.round(v * 100) / 100 : null);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400e3);
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const readJSON = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return dflt; } };
const writeJSON = (f, obj) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj, null, 1) + '\n'); };
const log = (...a) => console.log('[audit]', ...a);

// ---------- Actuals: SNOTEL hourly depth + precipitation ----------
// newSnow(day) = peak smoothed depth during the day (through midnight after) minus depth at the day's start.
// Gains up to CFG.noiseIn" with under CFG.minPrecip" of water are treated as sensor noise.
export function actualsFromHourly(depthRows, precipRows) {
  const smooth = (rows) => rows.map((r, i) => {
    const w = rows.slice(Math.max(0, i - 1), i + 2).map((x) => x.v).sort((a, b) => a - b);
    return { t: r.t, v: w[Math.floor(w.length / 2)] };
  });
  const dep = smooth(depthRows.filter((r) => app.isNum(r.v)));
  const pre = precipRows.filter((r) => app.isNum(r.v));
  const byDay = new Map();
  const dayOf = (t) => t.slice(0, 10);
  for (const r of dep) { if (!byDay.has(dayOf(r.t))) byDay.set(dayOf(r.t), []); byDay.get(dayOf(r.t)).push(r); }
  const out = {};
  const dates = [...byDay.keys()].sort();
  for (const d of dates) {
    const rows = byDay.get(d);
    if (rows.length < 12) continue;                      // too many missing hours
    const prevRows = byDay.get(addDays(d, -1));
    const start = prevRows && prevRows.length ? prevRows[prevRows.length - 1].v : rows[0].v;
    const next = byDay.get(addDays(d, 1));
    const peak = Math.max(...rows.map((r) => r.v), ...(next && next.length ? [next[0].v] : []));
    const pDay = pre.filter((r) => dayOf(r.t) === d), pPrev = pre.filter((r) => dayOf(r.t) === addDays(d, -1));
    let precip = null;
    if (pDay.length) {
      const p0 = pPrev.length ? pPrev[pPrev.length - 1].v : pDay[0].v;
      precip = Math.max(0, Math.max(...pDay.map((r) => r.v)) - p0);
    }
    let gain = Math.max(0, peak - start);
    if (gain <= CFG.noiseIn && precip !== null && precip < CFG.minPrecip) gain = 0;
    out[d] = { newSnow: r2(gain), depthStart: r2(start), depthPeak: r2(peak), precip: r2(precip), hours: rows.length };
  }
  return out;
}

function awdbRows(json, element) {
  let vals = [];
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (o.stationElement && o.stationElement.elementCode === element && Array.isArray(o.values)) vals = o.values;
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v);
  };
  walk(json);
  return vals.filter((v) => app.isNum(v.value)).map((v) => ({ t: String(v.date).replace(' ', 'T').slice(0, 16), v: v.value }))
    .sort((a, b) => (a.t < b.t ? -1 : 1));
}

async function fetchActuals(start, end) {
  const dep = [], pre = [];
  for (let a = start; a <= end; a = addDays(a, 31)) {
    const b = addDays(a, 30) < end ? addDays(a, 30) : end;
    const url = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?' + new URLSearchParams({
      stationTriplets: app.SNOTEL.triplet, elements: 'SNWD,PREC', duration: 'HOURLY',
      beginDate: `${addDays(a, -1)} 00:00`, endDate: `${addDays(b, 1)} 23:59`,
    });
    const j = await app.fetchJSON(url, 60000);
    dep.push(...awdbRows(j, 'SNWD')); pre.push(...awdbRows(j, 'PREC'));
  }
  const dedupe = (rows) => [...new Map(rows.map((r) => [r.t, r])).values()].sort((x, y) => (x.t < y.t ? -1 : 1));
  const all = actualsFromHourly(dedupe(dep), dedupe(pre));
  const out = {};
  for (const [d, v] of Object.entries(all)) if (d >= start && d <= end) out[d] = v;
  return out;
}

// ---------- Reconstructed history: what each model predicted 1-7 days ahead ----------
// Open-Meteo Previous Runs API, run through the app's own snowHour() at the Base elevation.
export function reconstructFromPreviousRuns(perModel, K = 7) {
  // perModel: [{ model, json }]; returns { date: { lead: { snow, lo, hi, conf, n } } }
  const sums = {}; // sums[date][lead] = [model totals]
  for (const { json } of perModel) {
    const h = json.hourly, u = json.hourly_units || {};
    if (!h || !h.time) continue;
    for (let k = 1; k <= K; k++) {
      const tk = `temperature_2m_previous_day${k}`, pk = `precipitation_previous_day${k}`;
      if (!h[tk] || !h[pk]) continue;
      const day = {};
      h.time.forEach((t, i) => {
        const tf = app.toF(h[tk][i], u[tk]), pin = app.toIn(h[pk][i], u[pk]);
        const s = app.snowHour(pin, tf);
        if (!s) return;
        const d = t.slice(0, 10);
        day[d] = day[d] || { s: 0, n: 0 };
        day[d].s += s.snow; day[d].n++;
      });
      for (const [d, v] of Object.entries(day)) {
        if (v.n < 20) continue;
        ((sums[d] = sums[d] || {})[k] = sums[d][k] || []).push(v.s);
      }
    }
  }
  const out = {};
  for (const [d, byK] of Object.entries(sums)) {
    for (const [k, arr] of Object.entries(byK)) {
      const med = app.median(arr), lo = Math.min(...arr), hi = Math.max(...arr);
      const agreement = arr.length >= 2 ? 1 - app.clamp((hi - lo) / (med + 3), 0, 1) : NaN;
      (out[d] = out[d] || {})[k] = { snow: r2(med), lo: r2(lo), hi: r2(hi), conf: app.confidenceScore(+k + 0.5, agreement), n: arr.length };
    }
  }
  return out;
}

async function fetchReconstructed(pastDays) {
  const z = app.RESORT.zones.find((x) => x.id === CFG.zone);
  const hourly = [];
  for (let k = 1; k <= 7; k++) hourly.push(`temperature_2m_previous_day${k}`, `precipitation_previous_day${k}`);
  const perModel = [];
  for (const options of CFG.backfillModels) {
    for (const model of options) {
      try {
        const url = 'https://previous-runs-api.open-meteo.com/v1/forecast?' + app.omParams({
          latitude: app.RESORT.lat, longitude: app.RESORT.lon, elevation: Math.round(z.elevFt * 0.3048),
          hourly: hourly.join(','), models: model, past_days: String(pastDays), forecast_days: '1',
        });
        perModel.push({ model, json: await app.fetchJSON(url, 60000) });
        log('previous runs ok:', model);
        break;
      } catch (e) { log('previous runs failed:', model, e.message); }
    }
  }
  return reconstructFromPreviousRuns(perModel);
}

// ---------- Today's snapshot of the app's own forecast ----------
async function takeSnapshot() {
  const settled = await Promise.allSettled([
    app.fetchDeterministic(), app.fetchJSON(app.upperURL()), app.fetchEnsemble('ecmwf_ifs025', 15), app.fetchEnsemble('gfs05', 35),
  ]);
  const val = (r) => (r.status === 'fulfilled' ? r.value : null);
  const raw = { det: val(settled[0]), upper: val(settled[1]), ensE: val(settled[2]), ensG: val(settled[3]), nws: null };
  if (!raw.det) throw new Error('deterministic models failed: ' + (settled[0].reason && settled[0].reason.message));
  const fc = app.buildForecast(raw);
  return {
    issued: fc.nowKey, issuedDate: fc.nowKey.slice(0, 10), appVersion: readAppVersion(), sources: fc.sources,
    days: fc.days.slice(0, CFG.maxLead + 1).map((d) => ({
      date: d.date, lead: d.i,
      base: { snow: r2(d.zones.base.snow), lo: r2(d.zones.base.lo), hi: r2(d.zones.base.hi), conf: d.zones.base.conf },
      mid: { snow: r2(d.zones.mid.snow) }, summit: { snow: r2(d.zones.summit.snow) },
    })),
  };
}
function readAppVersion() {
  const m = /APP_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'app', 'app.js'), 'utf8'));
  return m ? m[1] : null;
}

// ---------- Scoring ----------
export function pairScore(f, a, lo, hi) {
  const hit = (f >= CFG.snowDay) === (a >= CFG.snowDay);
  const inRange = app.isNum(lo) && app.isNum(hi) ? a >= lo - CFG.rangeSlack && a <= hi + CFG.rangeSlack : Math.abs(f - a) <= CFG.rangeSlack;
  const amount = Math.max(0, 1 - Math.abs(f - a) / Math.max(4, a));
  return { hit, inRange, amount };
}
export function summarize(pairs) {
  if (!pairs.length) return null;
  const n = pairs.length, mean = (f) => pairs.reduce((s, p) => s + f(p), 0) / n;
  const hit = mean((p) => (p.s.hit ? 1 : 0)), range = mean((p) => (p.s.inRange ? 1 : 0)), amount = mean((p) => p.s.amount);
  const big = pairs.filter((p) => p.a >= CFG.bigDay);
  return {
    n, rating: Math.round(100 * (CFG.weights.hit * hit + CFG.weights.range * range + CFG.weights.amount * amount)),
    hitRate: Math.round(100 * hit), inRange: Math.round(100 * range), amountScore: Math.round(100 * amount),
    mae: r2(mean((p) => Math.abs(p.f - p.a))), bias: r2(mean((p) => p.f - p.a)),
    bigDays: big.length, bigCaught: big.filter((p) => p.f >= CFG.bigDayCaught).length,
    fromApp: pairs.filter((p) => p.src === 'app').length, fromModels: pairs.filter((p) => p.src === 'models').length,
  };
}
export function buildPairs(snapshots, reconstructed, actuals, today) {
  // Prefer the app's own snapshot for a (target date, lead); fall back to reconstructed model history.
  const pairs = new Map();
  for (const [d, byK] of Object.entries(reconstructed)) {
    for (const [k, v] of Object.entries(byK)) pairs.set(`${d}|${k}`, { date: d, lead: +k, f: v.snow, lo: v.lo, hi: v.hi, conf: v.conf, src: 'models' });
  }
  for (const snap of snapshots) {
    for (const day of snap.days) {
      const lead = daysBetween(snap.issuedDate, day.date);
      if (lead < 1 || lead > CFG.maxLead || !app.isNum(day.base.snow)) continue;
      pairs.set(`${day.date}|${lead}`, { date: day.date, lead, f: day.base.snow, lo: day.base.lo, hi: day.base.hi, conf: day.base.conf, src: 'app' });
    }
  }
  const out = [];
  for (const p of pairs.values()) {
    const act = actuals[p.date];
    if (!act || !app.isNum(act.newSnow) || p.date >= today || p.date < CFG.seasonStart) continue;
    p.a = act.newSnow;
    p.s = pairScore(p.f, p.a, p.lo, p.hi);
    out.push(p);
  }
  return out.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.lead - y.lead));
}
export function buildReport(pairs, actuals, today, meta = {}) {
  const inLeads = (a, b) => pairs.filter((p) => p.lead >= a && p.lead <= b);
  const buckets = CFG.buckets.map(([a, b]) => ({ leads: a === b ? `${a}` : `${a}-${b}`, ...(summarize(inLeads(a, b)) || { n: 0 }) }));
  const headline = {
    d1to3: summarize(inLeads(1, 3)), d4to7: summarize(inLeads(4, 7)), d8to15: summarize(inLeads(8, 15)),
  };
  // Storm days only: forecast or measured 1"+. Dry days are easy to get right and would inflate the rating.
  const storm = (ps) => ps.filter((p) => p.f >= CFG.snowDay || p.a >= CFG.snowDay);
  const stormHeadline = {
    d1to3: summarize(storm(inLeads(1, 3))), d4to7: summarize(storm(inLeads(4, 7))), d8to15: summarize(storm(inLeads(8, 15))),
  };
  // confidence calibration: are High-confidence calls actually better?
  const byTier = {};
  for (const p of pairs) {
    if (!app.isNum(p.conf)) continue;
    const t = app.tierOf(p.conf).t;
    (byTier[t] = byTier[t] || []).push(p);
  }
  const calibration = Object.fromEntries(Object.entries(byTier).map(([t, ps]) => [t, summarize(ps)]));
  // season totals at 1-day lead
  const d1 = inLeads(1, 1);
  const season = d1.length ? { days: d1.length, forecastIn: r2(d1.reduce((s, p) => s + p.f, 0)), actualIn: r2(d1.reduce((s, p) => s + p.a, 0)) } : null;
  // recent days: actual vs 1-, 3- and 7-day-ahead forecasts
  const dates = [...new Set(pairs.map((p) => p.date))].sort().slice(-21).reverse();
  const recent = dates.map((d) => {
    const get = (k) => { const p = pairs.find((x) => x.date === d && x.lead === k); return p ? r2(p.f) : null; };
    return { date: d, actual: actuals[d].newSnow, depth: actuals[d].depthPeak, f1: get(1), f3: get(3), f7: get(7) };
  });
  return {
    generated: new Date().toISOString(), today, seasonStart: CFG.seasonStart,
    zone: CFG.zone, zoneElevFt: app.RESORT.zones.find((z) => z.id === CFG.zone).elevFt,
    station: { name: app.SNOTEL.name, triplet: app.SNOTEL.triplet, elevFt: app.SNOTEL.elevFt },
    method: { weights: CFG.weights, snowDay: CFG.snowDay, bigDay: CFG.bigDay, rangeSlack: CFG.rangeSlack },
    pairs: pairs.length, daysScored: new Set(pairs.map((p) => p.date)).size,
    headline, stormHeadline, buckets, calibration, season, recent, ...meta,
  };
}

// ---------- Main ----------
async function main() {
  const args = new Set(process.argv.slice(2));
  const today = app.localKey(new Date()).slice(0, 10);
  const yesterday = addDays(today, -1);
  const start = CFG.seasonStart;
  const notes = [];

  let actuals = readJSON(path.join(DATA, 'actuals.json'), {});
  try { actuals = { ...actuals, ...(await fetchActuals(start, yesterday)) }; writeJSON(path.join(DATA, 'actuals.json'), actuals); log('actuals days:', Object.keys(actuals).length); }
  catch (e) { notes.push('SNOTEL actuals failed this run: ' + e.message); log('actuals failed:', e.message); }

  let recon = readJSON(path.join(DATA, 'reconstructed.json'), {});
  try {
    const past = Math.min(92, Math.max(8, daysBetween(start, today) + 1));
    const fresh = await fetchReconstructed(past);
    for (const [d, v] of Object.entries(fresh)) recon[d] = { ...(recon[d] || {}), ...v };
    writeJSON(path.join(DATA, 'reconstructed.json'), recon);
    log('reconstructed days:', Object.keys(fresh).length);
  } catch (e) { notes.push('Model history failed this run: ' + e.message); log('reconstruct failed:', e.message); }

  if (!args.has('--no-snap')) {
    const f = path.join(DATA, 'forecasts', `${today}.json`);
    if (fs.existsSync(f)) log('snapshot exists for', today);
    else {
      try { writeJSON(f, await takeSnapshot()); log('snapshot saved', today); }
      catch (e) { notes.push('Snapshot failed this run: ' + e.message); log('snapshot failed:', e.message); }
    }
  }

  const dir = path.join(DATA, 'forecasts');
  const snapshots = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.json')).map((x) => readJSON(path.join(dir, x), null)).filter(Boolean) : [];
  const pairs = buildPairs(snapshots, recon, actuals, today);
  const report = buildReport(pairs, actuals, today, { snapshots: snapshots.length, firstSnapshot: snapshots.map((s) => s.issuedDate).sort()[0] || null, notes });
  writeJSON(OUT, report);
  log('pairs', pairs.length, 'days', report.daysScored, 'd1-3 rating', report.headline.d1to3 && report.headline.d1to3.rating);
  if (!report.pairs && notes.length) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
