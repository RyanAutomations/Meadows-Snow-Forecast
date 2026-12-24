'use strict';
/* Meadows Snow: elevation-split snowfall forecast to 35 days.
   Data: Open-Meteo (forecast + ensemble APIs, CC BY 4.0) and NOAA NWS (api.weather.gov). */

const APP_VERSION = '1.11.1';

// ---------- Resort config (add more resorts here later) ----------
const RESORT = {
  id: 'meadows',
  name: 'Mt. Hood Meadows',
  lat: 45.3350,
  lon: -121.6670,
  tz: 'America/Los_Angeles',
  nwsZoneHint: 'PQR',
  zones: [
    // The owner's three reference points (2026-11-30): main lodge, top of Mt. Hood Express, top of Cascade Express
    { id: 'base', name: 'Base', elevFt: 5366, range: 'Main lodge', where: 'Main lodge' },
    { id: 'mid', name: 'Mid', elevFt: 6540, range: 'Top of Mt. Hood Express', where: 'Top of Mt. Hood Express' },
    { id: 'summit', name: 'Summit', elevFt: 7300, range: 'Top of Cascade Express', where: 'Top of Cascade Express' },
  ],
  liftHoldNote: 'Cascade Express, Shooting Star',
};
const MID_FT = 6540;
const SNOTEL = { triplet: '651:OR:SNTL', name: 'Mt Hood Test Site', elevFt: 5380 };
// Snowpack projection constants
const DEPTH_GRADIENT_PER_KFT = 0.12; // snow depth increases ~12% per 1,000 ft above the SNOTEL site
const NEW_SNOW_SETTLE = 0.8;         // new snow keeps ~80% of its depth after the first day of settling
const PACK_COMPACTION = 0.005;       // existing pack settles 0.5% per day
const MELT_DDF = 0.05;               // inches of water melted per °F-day above 32°F
const PACK_DENSITY = 0.35;           // converts melted water to depth lost
const RAIN_DEPTH_LOSS = 1.5;         // inches of depth lost per inch of rain on snow
const OVERRIDE_MAX_DAYS = 3;

const DET_MODELS = ['ecmwf_ifs', 'gfs_seamless', 'gem_seamless', 'icon_seamless'];
const DET_FALLBACKS = [
  ['ecmwf_ifs025', 'gfs_seamless', 'gem_seamless', 'icon_seamless'],
  ['gfs_seamless', 'gem_seamless'],
  ['best_match'],
];
const MODEL_LABEL = {
  ecmwf_ifs: 'ECMWF 9 km', ecmwf_ifs025: 'ECMWF 25 km', gfs_seamless: 'GFS / HRRR',
  gem_seamless: 'Canadian GEM', icon_seamless: 'German ICON', best_match: 'Best match',
};
const DAYS = 35;
const LAPSE_F_PER_KFT = 3.5;   // standard-ish moist lapse rate used for ensemble zone temps
const SUMMIT_GUST_FACTOR = 1.3; // ridge gust vs free-air sustained
const MID_GUST_FACTOR = 1.15;
const OPS_START = 8, OPS_END = 16; // lift operating hours for wind-hold flag
const SUST_FACTOR = { summit: 0.9, mid: 0.75, base: 0 }; // sustained wind vs free-air wind at zone height
const NEAR_DAYS = 7;              // 7-Day Detail cards
const NEAR_STORE_DAYS = 16;       // hourly store length (Grid view uses all 16 days)
const GRID_DAYS = 30;
const FIRST_CHAIR_HOUR = 9;          // snow from 6 PM the night before to 9 AM counts as "by first chair"

const LS = { cache: 'sf.cache.v1', settings: 'sf.settings.v1', point: 'sf.nwspoint.v1', hint: 'sf.hint.v1' };
const DEFAULT_SETTINGS = { zone: 'mid', windAmber: 35, windRed: 50, view: 'grid', spZoom: 'fit', depthOverride: null, compare: false, blockHrs: 6, reportSize: 20, reportRate: 1 };

// ---------- Small utils ----------
const $ = (s) => document.querySelector(s);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function quantile(arr, q) {
  const a = arr.filter(isNum).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const pos = (a.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}
const median = (a) => quantile(a, 0.5);
const mean = (a) => { const b = a.filter(isNum); return b.length ? b.reduce((s, v) => s + v, 0) / b.length : NaN; };
const maxOf = (a) => { const b = a.filter(isNum); return b.length ? Math.max(...b) : NaN; };
const minOf = (a) => { const b = a.filter(isNum); return b.length ? Math.min(...b) : NaN; };
const sumOf = (a) => a.filter(isNum).reduce((s, v) => s + v, 0);
function interp(pts, x) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// Unit conversion driven by the API's own unit strings, so a unit change upstream won't break math.
function toF(v, u) { if (!isNum(v)) return null; return /F/.test(u || '') ? v : v * 9 / 5 + 32; }
function toIn(v, u) {
  if (!isNum(v)) return null; u = u || '';
  if (/inch|^in/.test(u)) return v;
  if (/cm/.test(u)) return v / 2.54;
  return v / 25.4; // mm
}
function toDepthIn(v, u) {
  if (!isNum(v)) return null; u = u || '';
  if (/inch|^in/.test(u)) return v;
  if (/ft/.test(u)) return v * 12;
  if (/cm/.test(u)) return v / 2.54;
  if (/mm/.test(u)) return v / 25.4;
  return v * 39.3701; // meters
}
function toFt(v, u) { if (!isNum(v)) return null; return /ft|feet/.test(u || '') ? v : v * 3.28084; }
function toMph(v, u) {
  if (!isNum(v)) return null; u = u || '';
  if (/mp/.test(u)) return v;
  if (/km/.test(u)) return v * 0.621371;
  if (/kn/.test(u)) return v * 1.15078;
  if (/m\/s|m_s|ms/.test(u)) return v * 2.23694;
  return v;
}

// Local time key "YYYY-MM-DDTHH:MM" in the resort's time zone.
const fmtParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: RESORT.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function localKey(date) {
  const p = {};
  for (const x of fmtParts.formatToParts(date)) p[x.type] = x.value;
  const hh = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day}T${hh}:${p.minute}`;
}
function dateLabel(dateStr, idx) {
  const d = new Date(dateStr + 'T12:00:00');
  const dow = idx === 0 ? 'Today' : idx === 1 ? 'Tmrw' : d.toLocaleDateString('en-US', { weekday: 'short' });
  const md = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return { dow, md };
}

// ---------- Snow physics ----------
// Snow-to-liquid ratio by zone temperature (°F).
const SLR_PTS = [[5, 18], [12, 16], [18, 14], [23, 12], [27, 10], [30, 8.5], [33, 7], [36, 6]];
function snowHour(precipIn, tempF) {
  if (!isNum(precipIn) || !isNum(tempF)) return null;
  const frac = clamp((36 - tempF) / 5, 0, 1); // 31°F or colder = all snow, 36°F+ = rain
  const slr = interp(SLR_PTS, tempF);
  return { snow: precipIn * frac * slr, swe: precipIn * frac, rain: precipIn * (1 - frac) };
}
function qualityFor(slr) {
  // Same names and thresholds as the 7-Day Detail block tags (qualityTag)
  if (!isNum(slr)) return null;
  if (slr >= 14) return { k: 'dry', t: 'Blower Powder' };
  if (slr >= 10.5) return { k: 'pow', t: 'Powder' };
  if (slr >= 8) return { k: 'med', t: 'Dense Powder' };
  return { k: 'heavy', t: 'Heavy / Cascade Concrete' };
}

// ---------- Confidence ----------
// Prior: typical skill of daily precip forecasts by lead time (days). Then scaled by observed agreement.
const PRIOR_PTS = [[0, 97], [1, 94], [2, 90], [3, 85], [5, 75], [7, 62], [10, 45], [14, 28], [21, 15], [28, 10], [35, 7]];
function confidenceScore(leadDays, agreement) {
  const p = interp(PRIOR_PTS, leadDays) / 100;
  const s = isNum(agreement) ? clamp(agreement, 0.05, 1) : 0.5;
  return Math.round(100 * Math.pow(p, 0.7) * Math.pow(s, 0.3));
}
function tierOf(c) {
  if (c >= 70) return { k: 'high', t: 'High' };
  if (c >= 45) return { k: 'med', t: 'Medium' };
  if (c >= 25) return { k: 'low', t: 'Low' };
  return { k: 'trend', t: 'Trend' };
}
const TIER_ORDER = { high: 0, med: 1, low: 2, trend: 3 };

// ---------- Fetching ----------
async function fetchJSON(url, timeoutMs = 25000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    const txt = await r.text();
    let j = null;
    try { j = JSON.parse(txt); } catch (e) { /* not json */ }
    if (!r.ok) {
      const reason = (j && (j.reason || j.detail || j.title)) || `HTTP ${r.status}`;
      const err = new Error(reason); err.status = r.status; throw err;
    }
    if (j && j.error) throw new Error(j.reason || 'API error');
    return j;
  } finally { clearTimeout(t); }
}
function omParams(obj) {
  return new URLSearchParams({
    temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', precipitation_unit: 'inch', timezone: RESORT.tz, ...obj,
  }).toString();
}
function detURL(models) {
  const n = RESORT.zones.length;
  return 'https://api.open-meteo.com/v1/forecast?' + omParams({
    latitude: Array(n).fill(RESORT.lat).join(','),
    longitude: Array(n).fill(RESORT.lon).join(','),
    elevation: RESORT.zones.map((z) => Math.round(z.elevFt * 0.3048)).join(','),
    hourly: 'temperature_2m,precipitation,freezing_level_height,wind_speed_10m,wind_gusts_10m,cloud_cover,relative_humidity_2m,wind_direction_10m',
    models: models.join(','),
    forecast_days: '16',
    past_days: '1',
  });
}
function upperURL() {
  return 'https://api.open-meteo.com/v1/forecast?' + omParams({
    latitude: RESORT.lat, longitude: RESORT.lon,
    hourly: 'wind_speed_850hPa,wind_speed_700hPa,geopotential_height_850hPa,geopotential_height_700hPa',
    models: 'gfs_seamless',
    forecast_days: '16',
  });
}
function ensURL(model, days, lite) {
  return 'https://ensemble-api.open-meteo.com/v1/ensemble?' + omParams({
    latitude: RESORT.lat, longitude: RESORT.lon,
    elevation: Math.round(MID_FT * 0.3048),
    hourly: lite ? 'temperature_2m,precipitation' : 'temperature_2m,precipitation,freezing_level_height,wind_gusts_10m',
    models: model,
    forecast_days: String(days),
  });
}
async function fetchEnsemble(model, days) {
  try { return await fetchJSON(ensURL(model, days), 40000); }
  catch (e) {
    if (e.status === 400) return fetchJSON(ensURL(model, days, true), 40000); // a variable not offered for this model
    throw e;
  }
}
async function fetchDeterministic() {
  const chains = [DET_MODELS, ...DET_FALLBACKS];
  let lastErr;
  for (const models of chains) {
    try {
      const j = await fetchJSON(detURL(models));
      return { blocks: Array.isArray(j) ? j : [j], models };
    } catch (e) {
      lastErr = e;
      if (e.name === 'AbortError' || !e.status || e.status >= 500) break; // network issue: don't burn retries
    }
  }
  throw lastErr;
}

function walk(o, fn) {
  if (!o || typeof o !== 'object') return;
  fn(o);
  for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, fn);
}
async function fetchSnotel() {
  const end = localKey(new Date()).slice(0, 10);
  const begin = localKey(new Date(Date.now() - 10 * 86400e3)).slice(0, 10);
  const url = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?' + new URLSearchParams({
    stationTriplets: SNOTEL.triplet, elements: 'SNWD,WTEQ', duration: 'DAILY', beginDate: begin, endDate: end,
  });
  const j = await fetchJSON(url, 15000);
  const series = {};
  walk(j, (o) => {
    if (o.stationElement && Array.isArray(o.values)) series[o.stationElement.elementCode] = o.values;
  });
  const snwd = (series.SNWD || []).filter((v) => isNum(v.value));
  if (!snwd.length) throw new Error('No SNOTEL snow depth');
  const last = snwd[snwd.length - 1];
  const swe = (series.WTEQ || []).filter((v) => isNum(v.value));
  return {
    depth: last.value, date: String(last.date).slice(0, 10),
    swe: swe.length ? swe[swe.length - 1].value : null,
    history: snwd.map((v) => ({ date: String(v.date).slice(0, 10), depth: v.value })),
  };
}
// Last-24h depth change from SNOTEL hourly readings ("observed new snow" at 5,380 ft)
async function fetchSnotelHourly() {
  const nowK = localKey(new Date());
  const begin = localKey(new Date(Date.now() - 30 * 3600e3)).replace('T', ' ');
  const url = 'https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data?' + new URLSearchParams({
    stationTriplets: SNOTEL.triplet, elements: 'SNWD', duration: 'HOURLY',
    beginDate: begin, endDate: nowK.replace('T', ' '),
  });
  const j = await fetchJSON(url, 15000);
  let vals = [];
  walk(j, (o) => { if (o.stationElement && o.stationElement.elementCode === 'SNWD' && Array.isArray(o.values)) vals = o.values; });
  vals = vals.filter((v) => isNum(v.value)).map((v) => ({ t: new Date(String(v.date).replace(' ', 'T')).getTime(), v: v.value }))
    .filter((v) => isNum(v.t)).sort((a, b) => a.t - b.t);
  if (vals.length < 2) throw new Error('No hourly SNOTEL');
  const last = vals[vals.length - 1];
  let prev = null, best = Infinity;
  for (const v of vals) { const d = Math.abs(last.t - 24 * 3600e3 - v.t); if (d < best) { best = d; prev = v; } }
  if (!prev || best > 4 * 3600e3) throw new Error('No reading near 24 h ago');
  return { change: last.v - prev.v, depthNow: last.v, hours: Math.round((last.t - prev.t) / 3600e3), at: last.t };
}

async function fetchModelDepth() {
  const n = RESORT.zones.length;
  const url = 'https://api.open-meteo.com/v1/forecast?' + omParams({
    latitude: Array(n).fill(RESORT.lat).join(','),
    longitude: Array(n).fill(RESORT.lon).join(','),
    elevation: RESORT.zones.map((z) => Math.round(z.elevFt * 0.3048)).join(','),
    hourly: 'snow_depth', forecast_days: '1',
  });
  const j = await fetchJSON(url, 15000);
  const blocks = Array.isArray(j) ? j : [j];
  const nowH = localKey(new Date()).slice(0, 13);
  const out = {};
  RESORT.zones.forEach((z, zi) => {
    const b = blocks[zi] || blocks[0];
    const sd = seriesOf(b, 'snow_depth');
    if (!sd) return;
    let i = b.hourly.time.findIndex((t) => t >= nowH);
    if (i < 0) i = b.hourly.time.length - 1;
    const v = toDepthIn(sd.data[i], sd.unit);
    if (isNum(v)) out[z.id] = v;
  });
  return out;
}

async function fetchNWS() {
  let pt = null;
  try { pt = JSON.parse(localStorage.getItem(LS.point) || 'null'); } catch (e) { /* ignore */ }
  if (!pt || pt.lat !== RESORT.lat) {
    const j = await fetchJSON(`https://api.weather.gov/points/${RESORT.lat.toFixed(4)},${RESORT.lon.toFixed(4)}`);
    const p = j.properties;
    pt = { lat: RESORT.lat, office: p.gridId, x: p.gridX, y: p.gridY, grid: p.forecastGridData };
    localStorage.setItem(LS.point, JSON.stringify(pt));
  }
  const [grid, alerts, afd] = await Promise.allSettled([
    fetchJSON(pt.grid || `https://api.weather.gov/gridpoints/${pt.office}/${pt.x},${pt.y}`),
    fetchJSON(`https://api.weather.gov/alerts/active?point=${RESORT.lat.toFixed(4)},${RESORT.lon.toFixed(4)}`),
    (async () => {
      const list = await fetchJSON(`https://api.weather.gov/products/types/AFD/locations/${pt.office}`);
      const first = (list['@graph'] || [])[0];
      if (!first) return null;
      return fetchJSON(first['@id'] || `https://api.weather.gov/products/${first.id}`);
    })(),
  ]);
  return {
    office: pt.office,
    grid: grid.status === 'fulfilled' ? grid.value : null,
    alerts: alerts.status === 'fulfilled' ? alerts.value : null,
    afd: afd.status === 'fulfilled' ? afd.value : null,
  };
}

// ---------- Parsing helpers ----------
function seriesOf(block, v, model) {
  const h = block && block.hourly; if (!h) return null;
  const u = block.hourly_units || {};
  for (const k of [model ? `${v}_${model}` : null, v]) {
    if (k && Array.isArray(h[k])) return { data: h[k], unit: u[k] || u[v] || '' };
  }
  return null;
}
// Ensemble members: "precipitation", "precipitation_member01", ... (optionally model-suffixed)
function membersOf(block, v) {
  const h = block.hourly, u = block.hourly_units || {}, out = {};
  for (const k of Object.keys(h)) {
    if (k === v || (k.startsWith(v + '_member') && !/hPa/.test(k))) {
      const m = k.slice(v.length) || '_control';
      out[m] = { data: h[k], unit: u[k] || u[v] || '' };
    }
  }
  return out;
}
function groupByDate(times) {
  const map = new Map();
  times.forEach((t, i) => {
    const d = t.slice(0, 10);
    if (!map.has(d)) map.set(d, []);
    map.get(d).push(i);
  });
  return map;
}
function durHours(iso) {
  const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(iso || '');
  if (!m) return 1;
  return Math.max(1, (+m[1] || 0) * 24 + (+m[2] || 0) + Math.ceil((+m[3] || 0) / 60));
}
// NWS gridpoint layer -> { 'YYYY-MM-DDTHH': value } in resort-local hours
function nwsHourly(layer, kind) {
  const out = {};
  if (!layer || !Array.isArray(layer.values)) return out;
  const uom = layer.uom || '';
  for (const v of layer.values) {
    if (!isNum(v.value)) continue;
    const [start, dur] = String(v.validTime).split('/');
    const hrs = durHours(dur), t0 = new Date(start).getTime();
    let val = v.value;
    if (kind === 'amount') val = /mm/.test(uom) ? val / 25.4 : /cm/.test(uom) ? val / 2.54 : val;
    if (kind === 'height') val = /ft/.test(uom) ? val : val * 3.28084;
    for (let h = 0; h < hrs; h++) {
      const key = localKey(new Date(t0 + h * 3600e3)).slice(0, 13);
      out[key] = kind === 'amount' ? val / hrs : val;
    }
  }
  return out;
}

// ---------- Build the forecast model ----------
function buildForecast(raw) {
  const now = localKey(new Date());
  const today = now.slice(0, 10);
  const result = { builtAt: Date.now(), nowKey: now, zones: {}, days: [], sources: [], notes: [], nws: null, alerts: [], afd: null };

  // ---- Deterministic models (3 elevations, 4 models, 16 days)
  let det = null;
  if (raw.det) {
    const blocks = raw.det.blocks, models = raw.det.models;
    const time = blocks[0].hourly.time;
    const per = {}; // per[model][zone] = {T,P,snow,swe,rain,fzl,gust}
    for (const m of models) {
      const zz = {};
      RESORT.zones.forEach((z, zi) => {
        const b = blocks[zi] || blocks[0];
        const T = seriesOf(b, 'temperature_2m', m), P = seriesOf(b, 'precipitation', m);
        const F = seriesOf(b, 'freezing_level_height', m), G = seriesOf(b, 'wind_gusts_10m', m);
        const W = seriesOf(b, 'wind_speed_10m', m), C = seriesOf(b, 'cloud_cover', m);
        const RH = seriesOf(b, 'relative_humidity_2m', m), WD = seriesOf(b, 'wind_direction_10m', m);
        if (!T || !P) return;
        const n = time.length, o = { T: [], P: [], snow: [], swe: [], rain: [], fzl: [], gust: [], w10: [], cloud: [], rh: [], wdir: [] };
        let valid = 0;
        for (let i = 0; i < n; i++) {
          const t = toF(T.data[i], T.unit), p = toIn(P.data[i], P.unit);
          const s = snowHour(p, t);
          o.T.push(t); o.P.push(p);
          o.snow.push(s ? s.snow : null); o.swe.push(s ? s.swe : null); o.rain.push(s ? s.rain : null);
          o.fzl.push(F ? toFt(F.data[i], F.unit) : null);
          o.gust.push(G ? toMph(G.data[i], G.unit) : null);
          o.w10.push(W ? toMph(W.data[i], W.unit) : null);
          o.cloud.push(C && isNum(C.data[i]) ? C.data[i] : null);
          o.rh.push(RH && isNum(RH.data[i]) ? RH.data[i] : null);
          o.wdir.push(WD && isNum(WD.data[i]) ? WD.data[i] : null);
          if (s) valid++;
        }
        if (valid > 0) zz[z.id] = o;
      });
      if (Object.keys(zz).length) per[m] = zz;
    }
    const used = Object.keys(per);
    if (used.length) {
      det = { time, per, models: used, byDate: groupByDate(time) };
      result.sources.push(...used.map((m) => MODEL_LABEL[m] || m));
    }
  }

  // ---- Upper-air (free-air wind at zone heights)
  const freeAir = {}; // freeAir[zone][timeKey] = mph
  if (raw.upper && det) {
    const b = raw.upper;
    const t = b.hourly.time;
    const w8 = seriesOf(b, 'wind_speed_850hPa', 'gfs_seamless'), w7 = seriesOf(b, 'wind_speed_700hPa', 'gfs_seamless');
    const z8 = seriesOf(b, 'geopotential_height_850hPa', 'gfs_seamless'), z7 = seriesOf(b, 'geopotential_height_700hPa', 'gfs_seamless');
    if (w8 && w7) {
      for (const z of RESORT.zones) freeAir[z.id] = {};
      t.forEach((tk, i) => {
        const a8 = toMph(w8.data[i], w8.unit), a7 = toMph(w7.data[i], w7.unit);
        const h8 = z8 ? toFt(z8.data[i], z8.unit) : 4800, h7 = z7 ? toFt(z7.data[i], z7.unit) : 9900;
        if (!isNum(a8) || !isNum(a7) || !isNum(h8) || !isNum(h7) || h7 === h8) return;
        for (const z of RESORT.zones) {
          const f = clamp((z.elevFt - h8) / (h7 - h8), -0.3, 1.3);
          freeAir[z.id][tk] = Math.max(0, a8 + (a7 - a8) * f);
        }
      });
    }
  }

  // ---- Ensembles (mid elevation; other zones via lapse rate)
  const ensSets = [];
  for (const [key, label] of [['ensE', 'ECMWF ensemble (51)'], ['ensG', 'GFS ensemble (31)']]) {
    const b = raw[key];
    if (!b || !b.hourly) continue;
    const time = b.hourly.time, byDate = groupByDate(time);
    const T = membersOf(b, 'temperature_2m'), P = membersOf(b, 'precipitation');
    const F = membersOf(b, 'freezing_level_height'), G = membersOf(b, 'wind_gusts_10m');
    const ids = Object.keys(P).filter((m) => T[m]);
    if (!ids.length) continue;
    // daily[date] = { zone: [member snow], fzl: [member median fzl], gust: [member max gust], swe/zone }
    const daily = {};
    for (const [d, idxs] of byDate) {
      const rec = { snow: {}, swe: {}, rain: {}, tmean: {}, fzl: [], gust: [], n: 0 };
      for (const z of RESORT.zones) { rec.snow[z.id] = []; rec.swe[z.id] = []; rec.rain[z.id] = []; rec.tmean[z.id] = []; }
      for (const m of ids) {
        const zs = {}, zw = {}, zr = {}; for (const z of RESORT.zones) { zs[z.id] = 0; zw[z.id] = 0; zr[z.id] = 0; }
        let validH = 0, tsum = 0; const fz = [], gu = [];
        for (const i of idxs) {
          const tm = toF(T[m].data[i], T[m].unit), p = toIn(P[m].data[i], P[m].unit);
          if (!isNum(tm) || !isNum(p)) continue;
          validH++; tsum += tm;
          for (const z of RESORT.zones) {
            const tz = tm - LAPSE_F_PER_KFT * (z.elevFt - MID_FT) / 1000;
            const s = snowHour(p, tz); zs[z.id] += s.snow; zw[z.id] += s.swe; zr[z.id] += s.rain;
          }
          if (F[m]) { const f = toFt(F[m].data[i], F[m].unit); if (isNum(f)) fz.push(f); }
          else fz.push(MID_FT + (tm - 32) / LAPSE_F_PER_KFT * 1000);
          if (G[m]) { const g = toMph(G[m].data[i], G[m].unit); if (isNum(g)) gu.push(g); }
        }
        if (validH < 18) continue; // partial day at the end of the run
        rec.n++;
        for (const z of RESORT.zones) {
          rec.snow[z.id].push(zs[z.id]); rec.swe[z.id].push(zw[z.id]); rec.rain[z.id].push(zr[z.id]);
          rec.tmean[z.id].push(tsum / validH - LAPSE_F_PER_KFT * (z.elevFt - MID_FT) / 1000);
        }
        rec.fzl.push(median(fz)); rec.gust.push(maxOf(gu));
      }
      if (rec.n) daily[d] = rec;
    }
    ensSets.push({ key, label, daily });
    result.sources.push(label);
  }

  // ---- NWS
  let nws = null;
  if (raw.nws && raw.nws.grid && raw.nws.grid.properties) {
    const p = raw.nws.grid.properties;
    const snowH = nwsHourly(p.snowfallAmount, 'amount');
    const slH = nwsHourly(p.snowLevel, 'height');
    const elevFt = p.elevation && isNum(p.elevation.value) ? toFt(p.elevation.value, p.elevation.unitCode) : null;
    const daily = {};
    const add = (obj, field) => {
      for (const [k, v] of Object.entries(obj)) {
        const d = k.slice(0, 10);
        daily[d] = daily[d] || { snow: 0, snowHrs: 0, sl: [], hours: {} };
        if (field === 'snow') { daily[d].snow += v; daily[d].snowHrs++; daily[d].hours[k] = v; }
        else daily[d].sl.push(v);
      }
    };
    add(snowH, 'snow'); add(slH, 'sl');
    nws = { elevFt, daily, office: raw.nws.office, snowLevelHourly: slH };
    result.sources.push('NWS ' + (raw.nws.office || '') + ' gridpoint');
  }
  if (raw.nws && raw.nws.alerts && Array.isArray(raw.nws.alerts.features)) {
    result.alerts = raw.nws.alerts.features.map((f) => f.properties).filter(Boolean).map((p) => ({
      event: p.event, headline: p.headline, severity: p.severity, ends: p.ends || p.expires, desc: p.description, instr: p.instruction,
    }));
  }
  if (raw.nws && raw.nws.afd && raw.nws.afd.productText) {
    result.afd = { time: raw.nws.afd.issuanceTime, text: raw.nws.afd.productText, office: raw.nws.office };
  }

  // ---- Day list (today + 34)
  const dates = [];
  {
    const d0 = new Date(today + 'T12:00:00Z');
    for (let i = 0; i < DAYS; i++) dates.push(new Date(d0.getTime() + i * 86400e3).toISOString().slice(0, 10));
  }

  const opsHour = (tk) => { const h = +tk.slice(11, 13); return h >= OPS_START && h <= OPS_END; };

  dates.forEach((date, di) => {
    const day = { date, i: di, zones: {} };
    const idxs = det ? (det.byDate.get(date) || []) : [];
    const nd = nws && nws.daily[date];

    // Snow level (shared across zones)
    let slModel = NaN, slNws = NaN;
    if (nd && nd.sl.length >= 12) slNws = median(nd.sl);
    if (idxs.length) {
      const fz = [];
      for (const m of det.models) {
        const o = det.per[m].mid || Object.values(det.per[m])[0];
        // snow level during precip hours when possible
        const wet = idxs.filter((i) => isNum(o.P[i]) && o.P[i] > 0.005 && isNum(o.fzl[i]));
        const use = wet.length >= 2 ? wet : idxs.filter((i) => isNum(o.fzl[i]));
        if (use.length) fz.push(median(use.map((i) => o.fzl[i])));
      }
      if (fz.length) slModel = median(fz) - 1000;
    }
    const ensDay = ensSets.map((s) => s.daily[date]).filter(Boolean);
    if (!isNum(slModel) && ensDay.length) slModel = median(ensDay.flatMap((r) => r.fzl)) - 1000;
    day.snowLevelFt = isNum(slNws) ? slNws : slModel;
    day.snowLevelSrc = isNum(slNws) ? 'NWS' : 'model';
    day.freezingFt = isNum(slModel) ? slModel + 1000 : NaN;

    let summitOpsGust = NaN;

    for (const z of RESORT.zones) {
      const zd = { perModel: {} };
      // --- deterministic
      const detTotals = [], detSwe = [], hiT = [], loT = [], gusts = [], opsGusts = [], rainT = [];
      let hourlyBlend = null;
      if (idxs.length >= 18) {
        for (const m of det.models) {
          const o = det.per[m][z.id]; if (!o) continue;
          const okH = idxs.filter((i) => isNum(o.snow[i]));
          if (okH.length < 18) continue;
          const s = sumOf(okH.map((i) => o.snow[i]));
          detTotals.push(s); zd.perModel[m] = s;
          detSwe.push(sumOf(okH.map((i) => o.swe[i])));
          rainT.push(sumOf(okH.map((i) => o.rain[i])));
          hiT.push(maxOf(okH.map((i) => o.T[i]))); loT.push(minOf(okH.map((i) => o.T[i])));
          const gz = (i) => {
            const g = o.gust[i];
            const fa = freeAir[z.id] ? freeAir[z.id][det.time[i]] : undefined;
            const f = z.id === 'summit' ? SUMMIT_GUST_FACTOR : z.id === 'mid' ? MID_GUST_FACTOR : 0;
            return Math.max(isNum(g) ? g : 0, isNum(fa) && f ? fa * f : 0) || null;
          };
          gusts.push(maxOf(okH.map(gz)));
          opsGusts.push(maxOf(okH.filter((i) => opsHour(det.time[i])).map(gz)));
        }
        // 6-hour blocks from hourly cross-model medians
        hourlyBlend = [0, 1, 2, 3].map((q) => {
          const hrs = idxs.filter((i) => Math.floor(+det.time[i].slice(11, 13) / 6) === q);
          const snow = [], temp = [], gust = [], fz = [];
          for (const m of det.models) {
            const o = det.per[m][z.id]; if (!o) continue;
            const ok = hrs.filter((i) => isNum(o.snow[i]));
            if (!ok.length) continue;
            snow.push(sumOf(ok.map((i) => o.snow[i])));
            temp.push(mean(ok.map((i) => o.T[i])));
            fz.push(mean(ok.map((i) => o.fzl[i])));
            gust.push(maxOf(ok.map((i) => {
              const fa = freeAir[z.id] ? freeAir[z.id][det.time[i]] : undefined;
              const f = z.id === 'summit' ? SUMMIT_GUST_FACTOR : z.id === 'mid' ? MID_GUST_FACTOR : 0;
              return Math.max(isNum(o.gust[i]) ? o.gust[i] : 0, isNum(fa) && f ? fa * f : 0);
            })));
          }
          return { snow: median(snow), temp: median(temp), gust: median(gust), sl: median(fz) - 1000 };
        });
      }
      const detMed = detTotals.length ? median(detTotals) : NaN;

      // --- ensemble members (combine all systems that cover this day)
      const members = ensDay.flatMap((r) => r.snow[z.id]);
      const memberSwe = ensDay.flatMap((r) => r.swe[z.id]);
      let ens = null;
      if (members.length >= 5) {
        const pr = (th) => Math.round(100 * members.filter((v) => v >= th).length / members.length);
        ens = {
          n: members.length, p10: quantile(members, 0.1), p25: quantile(members, 0.25), p50: median(members),
          p75: quantile(members, 0.75), p90: quantile(members, 0.9), pr1: pr(1), pr6: pr(6), pr12: pr(12),
          systems: ensSets.filter((s) => s.daily[date]).map((s) => s.label),
        };
      }

      // --- blend
      let snow = NaN, lo = NaN, hi = NaN;
      if (isNum(detMed) && ens) {
        const w = di <= 2 ? 0.75 : di <= 6 ? 0.55 : 0.35;
        snow = w * detMed + (1 - w) * ens.p50;
        lo = Math.min(minOf(detTotals), ens.p25); hi = Math.max(maxOf(detTotals), ens.p75);
      } else if (isNum(detMed)) {
        snow = detMed; lo = minOf(detTotals); hi = maxOf(detTotals);
      } else if (ens) {
        snow = ens.p50; lo = ens.p25; hi = ens.p75;
      }
      if (isNum(lo)) lo = Math.min(lo, snow);
      if (isNum(hi)) hi = Math.max(hi, snow);

      // --- agreement -> confidence
      const spreads = [];
      if (ens) spreads.push((ens.p75 - ens.p25) / (ens.p50 + 3));
      if (detTotals.length >= 2) spreads.push((maxOf(detTotals) - minOf(detTotals)) / (detMed + 3));
      const agreement = spreads.length ? 1 - clamp(mean(spreads), 0, 1) : NaN;
      const conf = isNum(snow) ? confidenceScore(di + 0.5, agreement) : NaN;

      // --- quality
      let slr = NaN;
      const sweSum = isNum(detMed) && detSwe.length ? median(detSwe) : memberSwe.length ? median(memberSwe) : NaN;
      const snowBase = isNum(detMed) ? detMed : ens ? ens.p50 : NaN;
      if (isNum(sweSum) && sweSum > 0.02 && isNum(snowBase)) slr = snowBase / sweSum;

      // ensemble temps/gust fallback for days beyond the deterministic range
      let tHi = median(hiT), tLo = median(loT), gust = median(gusts), opsGust = median(opsGusts);
      if (!isNum(gust) && ensDay.length) {
        gust = median(ensDay.flatMap((r) => r.gust)); opsGust = gust;
      }

      let tMean = isNum(tHi) && isNum(tLo) ? (tHi + tLo) / 2 : NaN;
      if (!isNum(tMean) && ensDay.length) tMean = median(ensDay.flatMap((r) => r.tmean[z.id]));
      let rainZ = median(rainT);
      if (!isNum(rainZ) && ensDay.length) rainZ = median(ensDay.flatMap((r) => r.rain[z.id]));

      Object.assign(zd, {
        snow, lo, hi, detMed, detMin: minOf(detTotals), detMax: maxOf(detTotals), nModels: detTotals.length,
        ens, conf, tier: isNum(conf) ? tierOf(conf).k : 'trend', agreement,
        tHi, tLo, tMean, gust, opsGust, rain: rainZ, slr, quality: snow >= 0.5 ? qualityFor(slr) : null,
        blocks: hourlyBlend, gustFromEns: !gusts.length,
      });
      if (hourlyBlend && isNum(detMed)) {
        const bs = sumOf(hourlyBlend.map((b) => b.snow));
        if (bs > 0) hourlyBlend.forEach((b) => { b.snow = b.snow * snow / bs; });
      }
      if (z.id === 'summit') summitOpsGust = opsGust;
      day.zones[z.id] = zd;
    }
    day.summitOpsGust = summitOpsGust;
    if (nd && nd.snowHrs >= 18) day.nws = { snow: nd.snow, elevFt: nws.elevFt };
    result.days.push(day);
  });

  // ---- Window totals for headline tiles (per zone)
  for (const z of RESORT.zones) {
    const zt = {};
    if (det) {
      const i0 = det.time.findIndex((t) => t >= now.slice(0, 13));
      for (const [k, hrs] of [['h24', 24], ['h72', 72]]) {
        const tots = [];
        for (const m of det.models) {
          const o = det.per[m][z.id]; if (!o || i0 < 0) continue;
          const seg = o.snow.slice(i0, i0 + hrs);
          if (seg.filter(isNum).length >= hrs * 0.9) tots.push(sumOf(seg));
        }
        if (tots.length) {
          const confDays = result.days.slice(0, Math.ceil(hrs / 24)).map((d) => d.zones[z.id].conf);
          zt[k] = { v: median(tots), lo: minOf(tots), hi: maxOf(tots), conf: Math.round(mean(confDays)) };
        }
      }
    }
    for (const [k, n] of [['d7', 7], ['d35', DAYS]]) {
      const ds = result.days.slice(0, n).map((d) => d.zones[z.id]).filter((d) => isNum(d.snow));
      if (!ds.length) continue;
      zt[k] = {
        v: sumOf(ds.map((d) => d.snow)), lo: sumOf(ds.map((d) => d.lo)), hi: sumOf(ds.map((d) => d.hi)),
        conf: Math.round(mean(ds.map((d) => d.conf))), days: ds.length,
      };
    }
    result.zones[z.id] = zt;
  }

  // ---- Near-term hourly store (48 h back through the end of day 16) for the 7-Day Detail and Grid views
  if (det) {
    const i0 = det.time.findIndex((t) => t >= now.slice(0, 13));
    const lastDate = dates[NEAR_STORE_DAYS - 1];
    let iEnd = det.time.findIndex((t) => t.slice(0, 10) > lastDate);
    if (iEnd < 0) iEnd = det.time.length;
    const iStart = Math.max(0, i0 - 48);
    const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
    const r0 = (v) => (isNum(v) ? Math.round(v) : null);
    const time = det.time.slice(iStart, iEnd);
    const near = { time, nowIdx: i0 - iStart, zones: {}, nwsSL: [] };
    near.nwsSL = time.map((t) => (nws && isNum(nws.snowLevelHourly[t.slice(0, 13)]) ? r0(nws.snowLevelHourly[t.slice(0, 13)]) : null));
    for (const z of RESORT.zones) {
      const models = {};
      for (const m of det.models) {
        const o = det.per[m][z.id]; if (!o) continue;
        models[m] = {
          snow: o.snow.slice(iStart, iEnd).map(r2),
          swe: o.swe.slice(iStart, iEnd).map(r2),
          p: o.P.slice(iStart, iEnd).map(r2),
        };
      }
      const med = (k) => time.map((_, j) => median(det.models.map((m) => (det.per[m][z.id] ? det.per[m][z.id][k][iStart + j] : null))));
      const T = med('T'), fzl = med('fzl'), w10 = med('w10'), g10 = med('gust'), cloud = med('cloud'), rh = med('rh');
      // wind direction: vector mean across models (degrees the wind comes FROM)
      const wdir = time.map((_, j) => {
        let u = 0, v = 0, n = 0;
        for (const m of det.models) {
          const o = det.per[m][z.id]; if (!o) continue;
          const d = o.wdir[iStart + j], w = isNum(o.w10[iStart + j]) ? Math.max(1, o.w10[iStart + j]) : 1;
          if (!isNum(d)) continue;
          u += w * Math.sin(d * Math.PI / 180); v += w * Math.cos(d * Math.PI / 180); n++;
        }
        return n ? (Math.atan2(u, v) * 180 / Math.PI + 360) % 360 : null;
      });
      const fa = freeAir[z.id] || {};
      const gust = time.map((t, j) => {
        const a = fa[t], f = z.id === 'summit' ? SUMMIT_GUST_FACTOR : z.id === 'mid' ? MID_GUST_FACTOR : 0;
        const v = Math.max(isNum(g10[j]) ? g10[j] : 0, isNum(a) && f ? a * f : 0);
        return v || null;
      });
      const sust = time.map((t, j) => {
        const a = fa[t], f = SUST_FACTOR[z.id] || 0;
        const v = Math.max(isNum(w10[j]) ? w10[j] : 0, isNum(a) && f ? a * f : 0);
        return v || null;
      });
      near.zones[z.id] = { models, T: T.map(r0), fzl: fzl.map(r0), sust: sust.map(r0), gust: gust.map(r0), cloud: cloud.map(r0), rh: rh.map(r0), wdir: wdir.map(r0) };
    }
    result.near = near;
  }
  return result;
}

// ---------- Rendering ----------
let state = { settings: loadSettings(), fc: null, openDays: new Set() };

function loadSettings() {
  let st;
  try { st = { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(LS.settings) || '{}') }; }
  catch (e) { st = { ...DEFAULT_SETTINGS }; }
  if (st.view === 'daily') st.view = 'near';        // v1.2 and earlier view names
  if (st.view === 'snowpack') st.view = 'extended';
  if (!['grid', 'near', 'extended'].includes(st.view)) st.view = 'grid';
  if (!st.gridIntro) { st.view = 'grid'; st.gridIntro = true; }   // open on the new Grid view once after v1.5.0
  if (st.blockHrs !== 3 && st.blockHrs !== 6) st.blockHrs = 6;
  return st;
}
function saveSettings() { localStorage.setItem(LS.settings, JSON.stringify(state.settings)); }

function fmtIn(v) {
  if (!isNum(v)) return '-';
  if (v < 0.25) return '0';
  if (v < 1) return '<1';
  return String(Math.round(v));
}
function fmtRange(lo, hi) {
  if (!isNum(lo) || !isNum(hi)) return '';
  const a = fmtIn(lo), b = fmtIn(hi);
  return a === b ? '' : `${a}-${b}"`;
}
function fmtFt(v) { return isNum(v) ? (Math.round(v / 100) * 100).toLocaleString('en-US') + ' ft' : '-'; }
function fmtK(v) { return isNum(v) ? (Math.round(v / 100) / 10).toFixed(1) + 'k ft' : '-'; }
function fmtDeg(v) { return isNum(v) ? Math.round(v) + '°' : '-'; }
function fmtMph(v) { return isNum(v) ? Math.round(v) + ' mph' : '-'; }
function windClass(g) {
  if (!isNum(g)) return '';
  if (g >= state.settings.windRed) return 'w-red';
  if (g >= state.settings.windAmber) return 'w-amber';
  return '';
}
function badge(conf) {
  if (!isNum(conf)) return '';
  const t = tierOf(conf);
  return `<span class="badge t-${t.k}">${t.t} ${conf}%</span>`;
}

function renderZoneTabs() {
  const el = $('#zoneTabs');
  const near = state.settings.view === 'near', cmp = near && state.settings.compare;
  el.classList.toggle('four', near);
  el.innerHTML = RESORT.zones.map((z) => `
    <button role="tab" data-zone="${z.id}" aria-selected="${!cmp && state.settings.zone === z.id}">
      ${z.name}<small>${z.elevFt.toLocaleString('en-US')} ft</small>
    </button>`).join('') +
    (near ? `<button role="tab" data-zone="all" aria-selected="${cmp}" class="cmp-tab">All 3<small>compare</small></button>` : '');
  el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.zone === 'all') state.settings.compare = true;
    else { state.settings.zone = b.dataset.zone; state.settings.compare = false; }
    saveSettings(); renderZoneTabs(); render();
  }));
}

function renderAlerts(fc) {
  const el = $('#alerts');
  if (!fc.alerts || !fc.alerts.length) { el.innerHTML = ''; return; }
  el.innerHTML = fc.alerts.map((a, i) => `
    <button class="alert" data-i="${i}">
      <b>${esc(a.event || 'NWS alert')}</b>${a.ends ? ` <span>until ${esc(new Date(a.ends).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</span>` : ''}
      <div class="alert-body">${esc(a.headline || '')}\n\n${esc(a.desc || '')}${a.instr ? '\n\n' + esc(a.instr) : ''}</div>
    </button>`).join('');
  el.querySelectorAll('.alert').forEach((b) => b.addEventListener('click', () => b.classList.toggle('open')));
}

// ---------- 7-Day Detail (near-term) ----------
const BLOCK_DEFS = {
  6: [['Overnight', '12a-6a'], ['Morning', '6a-12p'], ['Afternoon', '12p-6p'], ['Evening', '6p-12a']],
  3: [['Late night', '12a-3a'], ['Pre-dawn', '3a-6a'], ['First chair', '6a-9a'], ['Morning', '9a-12p'],
    ['Midday', '12p-3p'], ['Afternoon', '3p-6p'], ['Evening', '6p-9p'], ['Night', '9p-12a']],
};
const QUALITY_CLASS = { blower: 'q-dry', pow: 'q-pow', dense: 'q-med', heavy: 'q-heavy', wet: 'q-wet', slush: 'q-wet', icy: 'q-icy', packed: 'q-pack', firm: 'q-firm' };
const nearState = { open: null, map: null, mapFor: null };

function windChill(tF, mph) {
  if (!isNum(tF)) return NaN;
  if (!isNum(mph) || tF > 50 || mph < 3) return tF;
  const v = Math.pow(mph, 0.16);
  return 35.74 + 0.6215 * tF - 35.75 * v + 0.4275 * tF * v;
}
function nearMap(fc) {
  if (nearState.mapFor !== fc) {
    nearState.map = new Map(fc.near.time.map((t, j) => [t.slice(0, 13), j]));
    nearState.mapFor = fc;
  }
  return nearState.map;
}
function nearIdxs(fc, date, h0, h1) {
  const map = nearMap(fc), out = [];
  for (let h = h0; h < h1; h++) {
    const j = map.get(`${date}T${String(h).padStart(2, '0')}`);
    if (j !== undefined) out.push(j);
  }
  return out;
}
// Median across models of the per-model sum over these hours.
function modelSum(Z, idxs, key) {
  const sums = [];
  for (const m of Object.keys(Z.models)) {
    const a = Z.models[m][key], vals = idxs.map((j) => a[j]).filter(isNum);
    if (idxs.length && vals.length >= Math.ceil(idxs.length / 2)) sums.push(sumOf(vals) * idxs.length / vals.length);
  }
  return sums.length ? { v: median(sums), lo: minOf(sums), hi: maxOf(sums) } : null;
}
function blockStats(fc, zid, idxs) {
  const Z = fc.near.zones[zid];
  if (!Z || !idxs.length) return null;
  const sn = modelSum(Z, idxs, 'snow'), sw = modelSum(Z, idxs, 'swe'), pr = modelSum(Z, idxs, 'p');
  const snow = sn ? sn.v : NaN, swe = sw ? sw.v : NaN, p = pr ? pr.v : NaN;
  const type = !isNum(p) || p < 0.01 ? null : (swe / p >= 0.8 ? 'snow' : swe / p >= 0.2 ? 'mix' : 'rain');
  const T = mean(idxs.map((j) => Z.T[j])), sust = mean(idxs.map((j) => Z.sust[j]));
  const slNws = mean(idxs.map((j) => fc.near.nwsSL[j]));
  const fzl = mean(idxs.map((j) => Z.fzl[j]));
  const sl = isNum(slNws) ? slNws : isNum(fzl) ? fzl - 1000 : NaN;
  const summitGust = maxOf(idxs.map((j) => fc.near.zones.summit && fc.near.zones.summit.gust[j]));
  return {
    snow, lo: sn ? sn.lo : NaN, hi: sn ? sn.hi : NaN, swe, p, rain: isNum(p) && isNum(swe) ? Math.max(0, p - swe) : NaN, type,
    T, Tmin: minOf(idxs.map((j) => Z.T[j])), Tmax: maxOf(idxs.map((j) => Z.T[j])), sust, gust: maxOf(idxs.map((j) => Z.gust[j])),
    summitGust, wc: windChill(T, sust), sl, slSrc: isNum(slNws) ? 'NWS' : 'model', fzl,
    slr: isNum(swe) && swe > 0.02 ? snow / swe : NaN,
    past: idxs.every((j) => j < fc.near.nowIdx), now: idxs.includes(fc.near.nowIdx),
  };
}
function priorTotals(fc, zid, idxs, hours) {
  const first = Math.min(...idxs), Z = fc.near.zones[zid];
  const prior = []; for (let j = Math.max(0, first - hours); j < first; j++) prior.push(j);
  const sn = modelSum(Z, prior, 'snow'), sw = modelSum(Z, prior, 'swe'), pr = modelSum(Z, prior, 'p');
  return { snow: sn ? sn.v : 0, rain: pr && sw ? Math.max(0, pr.v - sw.v) : 0 };
}
function qualityTag(b, prior48, prior18, hrs) {
  if (!b) return null;
  if (b.type === 'rain') return { k: 'wet', t: 'Rain / Wet' };
  if (b.type === 'mix') return { k: 'wet', t: 'Mixed / Wet' };
  if (b.snow >= (hrs === 3 ? 0.3 : 0.5)) {
    if (b.slr >= 14) return { k: 'blower', t: 'Blower Powder' };
    if (b.slr >= 10.5) return { k: 'pow', t: 'Powder' };
    if (b.slr >= 8) return { k: 'dense', t: 'Dense Powder' };
    return { k: 'heavy', t: 'Heavy / Cascade Concrete' };
  }
  if (b.T >= 36) return { k: 'slush', t: 'Soft / Slushy' };
  if (prior18.rain >= 0.1 && b.T <= 31) return { k: 'icy', t: 'Firm / Icy' };
  if (prior48.snow >= 1) return { k: 'packed', t: 'Packed Powder' };
  return { k: 'firm', t: 'Firm / Groomed' };
}
function dayBlocks(fc, d, zid, hrs) {
  const defs = BLOCK_DEFS[hrs];
  const blocks = defs.map((def, k) => {
    const idxs = nearIdxs(fc, d.date, k * hrs, (k + 1) * hrs);
    const b = blockStats(fc, zid, idxs);
    if (b) b.q = qualityTag(b, priorTotals(fc, zid, idxs, 48), priorTotals(fc, zid, idxs, 18), hrs);
    return b ? Object.assign(b, { name: def[0], range: def[1], k }) : null;
  });
  // Scale block snow so blocks add up to the day total used everywhere else (model + ensemble blend)
  const dz = d.zones[zid], bs = sumOf(blocks.map((b) => (b ? b.snow : NaN)));
  if (isNum(dz.snow) && bs > 0.05) {
    const f = dz.snow / bs;
    blocks.forEach((b) => { if (b) { b.snow *= f; b.lo *= f; b.hi *= f; } });
  }
  return blocks;
}
function firstChairSnow(fc, d, zid) {
  const prevDate = new Date(new Date(d.date + 'T12:00:00Z').getTime() - 86400e3).toISOString().slice(0, 10);
  const idxs = [...nearIdxs(fc, prevDate, 18, 24), ...nearIdxs(fc, d.date, 0, FIRST_CHAIR_HOUR)];
  const s = modelSum(fc.near.zones[zid], idxs, 'snow');
  return s ? s.v : NaN;
}
function last24Model(fc, zid) {
  const n = fc.near.nowIdx, idxs = [];
  for (let j = Math.max(0, n - 24); j < n; j++) idxs.push(j);
  const s = modelSum(fc.near.zones[zid], idxs, 'snow');
  return s ? s.v : NaN;
}
function slRelative(sl, zid) {
  if (!isNum(sl)) return '';
  const diff = zoneById(zid).elevFt - sl;
  const r = Math.round(Math.abs(diff) / 100) * 100;
  if (r < 200) return '<span class="sl-at">right at this zone</span>';
  return diff > 0 ? `<span class="sl-below">${r.toLocaleString('en-US')} ft below</span>` : `<span class="sl-above">${r.toLocaleString('en-US')} ft above (rain risk)</span>`;
}
const TYPE_LBL = { snow: 'Snow', mix: 'Mix', rain: 'Rain' };
function typeChip(t) { return t ? `<span class="pt pt-${t}">${TYPE_LBL[t]}</span>` : '<span class="pt pt-none">Dry</span>'; }
function qChip(q) { return q ? `<span class="chip ${QUALITY_CLASS[q.k] || ''}">${q.t}</span>` : ''; }

function renderNearSummary(fc, zids) {
  const one = zids.length === 1;
  const zv = (fn) => zids.map((z) => ({ z, v: fn(z) }));
  const val = (arr, fmt) => one
    ? `<div class="val">${fmt(arr[0].v)}</div>`
    : `<div class="val tri">${arr.map((a) => `<span><small>${zoneById(a.z).name[0]}</small>${fmt(a.v)}</span>`).join('')}</div>`;
  const inch = (v) => `${fmtIn(v)}<i>"</i>`;
  const zt = (k) => (z) => (fc.zones[z] && fc.zones[z][k] ? fc.zones[z][k].v : NaN);
  const conf = (k) => mean(zids.map((z) => (fc.zones[z] && fc.zones[z][k] ? fc.zones[z][k].conf : NaN)));
  const obs = fc.snowpackObs || {};
  let last24, last24Sub;
  if (obs.snotel24 && isNum(obs.snotel24.change)) {
    const c = obs.snotel24.change;
    last24 = `<div class="val">${c >= 0.5 ? Math.round(c) : 0}<i>"</i></div>`;
    last24Sub = c < -0.5 ? `Depth down ${Math.round(-c)}" (settling/melt). SNOTEL 5,380 ft` : 'SNOTEL depth change, 5,380 ft';
  } else {
    last24 = val(zv((z) => last24Model(fc, z)), inch);
    last24Sub = 'Model estimate (no SNOTEL)';
  }
  const fzNow = fc.near.zones.mid ? fc.near.zones.mid.fzl[fc.near.nowIdx] : NaN;
  const slNow = fc.near.nwsSL[fc.near.nowIdx];
  const cards = [
    ['Last 24 hrs', last24, last24Sub, ''],
    ['Next 24 hrs', val(zv(zt('h24')), inch), 'Forecast', badge(Math.round(conf('h24')))],
    ['Next 72 hrs', val(zv(zt('h72')), inch), 'Forecast', badge(Math.round(conf('h72')))],
    ['7-day total', val(zv(zt('d7')), inch), 'Forecast', badge(Math.round(conf('d7')))],
    ['Base depth', val(zv((z) => startDepth(fc, z).depth), (v) => `${isNum(v) ? Math.round(v) : '-'}<i>"</i>`),
      { snotel: 'SNOTEL, scaled', override: 'Your entry', model: 'Model estimate', none: 'Tap Set in Extended' }[startDepth(fc, zids[0]).src], ''],
    ['Freezing level', `<div class="val sm">${fmtFt(fzNow)}</div>`, isNum(slNow) ? `Snow level ${fmtFt(slNow)} (NWS)` : 'Now, model median', ''],
  ];
  $('#nearSummary').innerHTML = cards.map(([l, v, sub, b]) => `<div class="ns"><div class="lbl">${l}</div>${b}${v}<div class="ns-sub">${sub}</div></div>`).join('');
}

function blockRowHTML(b, zid) {
  if (!b) return '';
  const wcS = windClass(b.summitGust), wcZ = windClass(b.gust);
  const feels = isNum(b.wc) && b.T - b.wc >= 2 ? ` · feels ${fmtDeg(b.wc)}` : '';
  const top = zid !== 'summit' && isNum(b.summitGust) ? ` · top <span class="${wcS}">${Math.round(b.summitGust)}</span>` : '';
  const flag = wcS ? `<span class="chip ${wcS}">${wcS === 'w-red' ? 'Lift holds likely' : 'Wind risk up top'}</span>` : '';
  return `<div class="br${b.past ? ' past' : ''}${b.now ? ' now' : ''}">
    <div class="br-t"><b>${b.name}</b><span>${b.range}${b.now ? ' · now' : b.past ? ' · past' : ''}</span></div>
    <div class="br-s"><b>${fmtIn(b.snow)}<i>"</i></b>${typeChip(b.type)}</div>
    <div class="br-m">
      <div class="br-chips">${qChip(b.q)}${flag}</div>
      <div>${fmtDeg(b.T)}${feels} · wind ${isNum(b.sust) ? Math.round(b.sust) : '-'}, gusts <span class="${wcZ}">${isNum(b.gust) ? Math.round(b.gust) : '-'}</span> mph${top}</div>
      <div>Snow level ${fmtFt(b.sl)} ${slRelative(b.sl, zid)}</div>
    </div>
  </div>`;
}
function compareRowsHTML(perZone) {
  // perZone: { base: blocks[], mid: blocks[], summit: blocks[] }
  const n = perZone.mid.length;
  let h = `<div class="cmp-head"><span></span>${RESORT.zones.map((z) => `<span>${z.name}<small>${(z.elevFt / 1000).toFixed(1)}k</small></span>`).join('')}</div>`;
  for (let k = 0; k < n; k++) {
    const m = perZone.mid[k]; if (!m) continue;
    const wcS = windClass(m.summitGust);
    h += `<div class="cmp-row${m.past ? ' past' : ''}${m.now ? ' now' : ''}">
      <div class="cmp-t"><b>${m.name}</b><span>${m.range}</span></div>
      ${RESORT.zones.map((z) => {
        const b = perZone[z.id][k]; if (!b) return '<div class="cmp-c">-</div>';
        return `<div class="cmp-c"><b>${fmtIn(b.snow)}<i>"</i></b>${typeChip(b.type)}<span>${fmtDeg(b.T)}${isNum(b.wc) && b.T - b.wc >= 2 ? `/${fmtDeg(b.wc)}` : ''}</span><span class="${windClass(b.gust)}">g${isNum(b.gust) ? Math.round(b.gust) : '-'}</span></div>`;
      }).join('')}
      <div class="cmp-foot">SL ${fmtFt(m.sl)}${wcS ? ` · <span class="${wcS}">${wcS === 'w-red' ? 'Lift holds likely' : 'Wind risk up top'}</span>` : ''}${m.q ? ` · Mid: ${m.q.t}` : ''}</div>
    </div>`;
  }
  return h;
}

function sparkHTML(blocks) {
  const max = Math.max(1, ...blocks.map((b) => (b && isNum(b.snow) ? b.snow : 0)));
  return `<div class="spark">${blocks.map((b) => {
    const v = b && isNum(b.snow) ? b.snow : 0;
    const h = v < 0.25 ? 2 : 4 + 22 * v / max;
    return `<i class="${b && b.type === 'rain' ? 'r' : b && b.type === 'mix' ? 'm' : ''}${b && b.past ? ' p' : ''}" style="height:${h.toFixed(0)}px"></i>`;
  }).join('')}</div>`;
}

function renderNear(fc) {
  const el = $('#nearDays');
  if (!fc.near) { el.innerHTML = '<div class="status warn">Hourly model data didn\'t load, so the 7-day detail isn\'t available. Try refresh.</div>'; $('#nearSummary').innerHTML = ''; return; }
  const compare = state.settings.compare;
  const zid = state.settings.zone, hrs = state.settings.blockHrs;
  const zids = compare ? RESORT.zones.map((z) => z.id) : [zid];
  renderNearSummary(fc, zids);
  document.querySelectorAll('#blockSize button').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.hrs === hrs)));

  if (!nearState.open) {
    nearState.open = new Set([0, 1]);
    fc.days.slice(0, NEAR_DAYS).forEach((d) => { const w = new Date(d.date + 'T12:00:00').getDay(); if (w === 0 || w === 6) nearState.open.add(d.i); });
  }
  let html = '';
  for (const d of fc.days.slice(0, NEAR_DAYS)) {
    const l = dateLabel(d.date, d.i);
    const perZone = {};
    for (const z of zids) perZone[z] = dayBlocks(fc, d, z, hrs);
    const mainZ = compare ? 'mid' : zid;
    const blocks = perZone[mainZ], dz = d.zones[mainZ];
    const open = nearState.open.has(d.i);
    const chips = [];
    const fcS = firstChairSnow(fc, d, mainZ);
    if (isNum(fcS) && fcS >= 1) chips.push(`<span class="chip fc">${Math.round(fcS)}" by first chair</span>`);
    const best = blocks.filter(Boolean).filter((b) => !b.past).sort((a, b) => b.snow - a.snow)[0] || blocks.filter(Boolean)[0];
    if (best && best.q) chips.push(qChip(best.q));
    const wc = windClass(d.summitOpsGust);
    if (wc) chips.push(`<span class="chip ${wc}">${wc === 'w-red' ? 'Lift holds' : 'Windy'}</span>`);
    const rain = sumOf(blocks.map((b) => (b ? b.rain : NaN)));
    if (rain >= 0.1) chips.push(`<span class="chip rain">Rain ${rain.toFixed(1)}"</span>`);
    const sls = blocks.filter(Boolean).map((b) => b.sl).filter(isNum);
    const slTxt = sls.length ? (Math.max(...sls) - Math.min(...sls) < 300 ? fmtK(median(sls)) : `${fmtK(Math.min(...sls)).replace(' ft', '')}-${fmtK(Math.max(...sls))}`) : '-';
    const snowCell = compare
      ? `<div class="nd-tri">${zids.map((z) => `<span><small>${zoneById(z).name[0]}</small>${fmtIn(d.zones[z].snow)}"</span>`).join('')}</div>`
      : `<div class="nd-snow">${fmtIn(dz.snow)}<i>"</i><small>${fmtRange(dz.lo, dz.hi)}</small></div>`;
    html += `<article class="nd${open ? ' open' : ''}" id="nd-${d.i}">
      <button class="nd-head" data-i="${d.i}" aria-expanded="${open}">
        <div class="nd-date"><b>${l.dow}</b><span>${l.md}</span>${skiBadge(skiScore(fc, d, mainZ), d.i)}</div>
        ${snowCell}
        ${sparkHTML(blocks)}
        <div class="nd-conf">${badge(dz.conf)}<span class="chev" aria-hidden="true"></span></div>
        <div class="nd-chips">${chips.join('')}</div>
        <div class="nd-line">${fmtDeg(dz.tHi)}/${fmtDeg(dz.tLo)} · SL ${slTxt} · gust ${isNum(dz.gust) ? Math.round(dz.gust) : '-'}${!compare && zid !== 'summit' && isNum(d.summitOpsGust) ? ` (top ${Math.round(d.summitOpsGust)})` : ''} mph</div>
      </button>
      <div class="nd-body"><div class="nd-inner">
        ${compare ? compareRowsHTML(perZone) : blocks.map((b) => blockRowHTML(b, zid)).join('')}
      </div></div>
    </article>`;
  }
  el.innerHTML = html;
  bindSkiBadges(el);
  el.querySelectorAll('.nd-head').forEach((b) => b.addEventListener('click', () => {
    const i = +b.dataset.i, art = b.parentElement;
    const open = !nearState.open.has(i);
    if (open) nearState.open.add(i); else nearState.open.delete(i);
    art.classList.toggle('open', open); b.setAttribute('aria-expanded', String(open));
  }));
}

function renderConfNote(fc, zid) {
  const days = fc.days;
  const first = (k) => days.find((d) => TIER_ORDER[d.zones[zid].tier] >= TIER_ORDER[k]);
  const lbl = (d) => { const l = dateLabel(d.date, d.i); return `${l.dow} ${l.md} (day ${d.i + 1})`; };
  const m = first('med'), lo = first('low'), tr = first('trend');
  const parts = [];
  if (m && m.i > 0) parts.push(`Confidence drops below High on ${lbl(m)}`);
  if (lo) parts.push(`below Medium on ${lbl(lo)}`);
  if (tr) parts.push(`to Trend-only on ${lbl(tr)}`);
  $('#spConfNote').textContent = parts.length ? parts.join(', ') + '.' : '';
}

function renderDays(fc, zid) {
  const el = $('#days');
  let html = '', lastTier = null;
  const tierHeads = { high: 'High confidence', med: 'Medium confidence', low: 'Low confidence: expect changes', trend: 'Trend only: storm cycles, not totals' };
  const seen = new Set();
  for (const d of fc.days) {
    const z = d.zones[zid];
    const t = z.tier;
    if (!seen.has(t) && (lastTier === null || TIER_ORDER[t] > TIER_ORDER[lastTier])) {
      html += `<div class="tier-break">${tierHeads[t]}</div>`;
      seen.add(t); lastTier = t;
    }
    const l = dateLabel(d.date, d.i);
    const chips = [];
    if (z.quality) chips.push(`<span class="chip q-${z.quality.k}">${z.quality.t}</span>`);
    if (isNum(z.rain) && z.rain >= 0.1) chips.push(`<span class="chip rain">Rain ${z.rain.toFixed(1)}"</span>`);
    const wc = windClass(d.summitOpsGust);
    if (wc) chips.push(`<span class="chip ${wc}">${wc === 'w-red' ? 'Lift holds' : 'Windy'}</span>`);
    const rng = fmtRange(z.lo, z.hi);
    const open = state.openDays.has(d.i);
    html += `<article class="day t-${t}${z.snow < 0.25 ? ' zero' : ''}${open ? ' open' : ''}" id="day-${d.i}">
      <button class="day-row" data-i="${d.i}" aria-expanded="${open}">
        <div class="day-date"><b>${l.dow}</b><span>${l.md}</span>${skiBadge(skiScore(fc, d, zid), d.i)}</div>
        <div><div class="snow-val">${fmtIn(z.snow)}<small>"</small></div><div class="snow-rng">${rng || '&nbsp;'}</div></div>
        <div class="day-meta">${chips.length ? `<div class="chips">${chips.join('')}</div>` : ''}</div>
        <div class="day-conf">${badge(z.conf)}</div>
        <div class="day-line">SL ${fmtK(d.snowLevelFt)} · ${fmtDeg(z.tHi)}/${fmtDeg(z.tLo)} · Gust ${isNum(z.gust) ? Math.round(z.gust) : '-'}${z.gustFromEns ? '~' : ''}${zid !== 'summit' && isNum(d.summitOpsGust) ? ` (top ${Math.round(d.summitOpsGust)})` : ''} mph</div>
      </button>
      <div class="day-detail">${open ? detailHTML(d, zid) : ''}</div>
    </article>`;
  }
  el.innerHTML = html;
  bindSkiBadges(el);
  el.querySelectorAll('.day-row').forEach((b) => b.addEventListener('click', () => {
    const i = +b.dataset.i, art = b.parentElement;
    if (state.openDays.has(i)) { state.openDays.delete(i); art.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); }
    else {
      state.openDays.add(i); art.classList.add('open'); b.setAttribute('aria-expanded', 'true');
      art.querySelector('.day-detail').innerHTML = detailHTML(fc.days[i], state.settings.zone);
    }
  }));
}

function detailHTML(d, zid) {
  const z = d.zones[zid];
  let h = '';
  if (z.blocks) {
    const names = ['12-6a', '6a-12p', '12-6p', '6p-12a'];
    h += `<div class="blocks">${z.blocks.map((b, q) => `
      <div class="blk">${names[q]}<b>${fmtIn(b.snow)}"</b>${fmtDeg(b.temp)}<br><span class="${windClass(b.gust)}">${isNum(b.gust) ? Math.round(b.gust) : '-'} mph</span><br>SL ${isNum(b.sl) ? (Math.round(b.sl / 100) / 10).toFixed(1) + 'k' : '-'}</div>`).join('')}
    </div>`;
  }
  if (z.ens) {
    h += `<div class="sub">Chance of a big day (${z.ens.n} ensemble runs)</div>
      <div class="prob"><div><b>${z.ens.pr1}%</b>1"+</div><div><b>${z.ens.pr6}%</b>6"+</div><div><b>${z.ens.pr12}%</b>12"+</div></div>`;
  }
  h += '<dl class="kv">';
  const models = Object.entries(z.perModel || {});
  for (const [m, v] of models) h += `<dt>${esc(MODEL_LABEL[m] || m)}</dt><dd>${fmtIn(v)}"</dd>`;
  if (z.ens) h += `<dt>Ensemble middle 50%</dt><dd>${fmtIn(z.ens.p25)}-${fmtIn(z.ens.p75)}"</dd><dt>Ensemble 10-90%</dt><dd>${fmtIn(z.ens.p10)}-${fmtIn(z.ens.p90)}"</dd>`;
  if (d.nws && isNum(d.nws.snow)) h += `<dt>NWS official${d.nws.elevFt ? ` (grid at ${fmtFt(d.nws.elevFt)})` : ''}</dt><dd>${fmtIn(d.nws.snow)}"</dd>`;
  h += `<dt>Snow level (${d.snowLevelSrc})</dt><dd>${fmtFt(d.snowLevelFt)}</dd>`;
  h += `<dt>Freezing level</dt><dd>${fmtFt(d.freezingFt)}</dd>`;
  if (isNum(z.slr) && z.snow >= 0.5) h += `<dt>Snow-to-water ratio</dt><dd>${Math.round(z.slr)}:1</dd>`;
  h += `<dt>Summit gust, 8a-4p</dt><dd class="${windClass(d.summitOpsGust)}">${fmtMph(d.summitOpsGust)}</dd>`;
  h += `<dt>Confidence</dt><dd>${isNum(z.conf) ? z.conf + '%' : '-'}${isNum(z.agreement) ? ` (agreement ${Math.round(z.agreement * 100)}%)` : ''}</dd>`;
  h += '</dl>';
  if (zid !== 'summit' && windClass(d.summitOpsGust) === 'w-red') h += `<p class="small muted">Upper lifts at risk: ${esc(RESORT.liftHoldNote)}.</p>`;
  return h;
}

function renderAFD(fc) {
  const card = $('#afdCard');
  if (!fc.afd) { card.hidden = true; return; }
  card.hidden = false;
  $('#afdTime').textContent = fc.afd.time ? new Date(fc.afd.time).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  $('#afdText').textContent = fc.afd.text.replace(/\n{3,}/g, '\n\n').trim();
}

function renderUpdated(fc, extra) {
  const age = Date.now() - fc.builtAt;
  const t = new Date(fc.builtAt).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  $('#updated').textContent = `Updated ${t}${extra ? ' · ' + extra : ''}`;
  return age;
}

function render() {
  const fc = state.fc; if (!fc) return;
  const zid = state.settings.zone;
  renderAlerts(fc);
  if (state.settings.view === 'grid') renderGrid(fc);
  else if (state.settings.view === 'near') renderNear(fc);
  else { renderSnowpack(fc, zid); renderConfNote(fc, zid); renderDays(fc, zid); }
  renderAFD(fc);
}

function daysBetween(a, b) { return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400e3); }

function setStatus(msg, kind = '') {
  const el = $('#status');
  if (!msg) { el.hidden = true; return; }
  el.hidden = false; el.className = 'status ' + kind; el.textContent = msg;
}

// ---------- Ski Score (0-10 per day, per zone) ----------
// Documented in ARCHITECTURE.md section 9b. Wind always uses the summit (upper-lift holds).
const SKI = {
  BASE: 3.5,                    // an ordinary open, dry, calm day starts here
  FRESH_MAX: 4.5, FRESH_K: 5,   // fresh snow (6 PM prior day to noon): 4.5 * (1 - e^(-in/5))
  STORM_MAX: 1.0, STORM_K: 15,  // prior 3 days of snow: 1.0 * (1 - e^(-in/15))
  BLUEBIRD_FRESH: 4,            // inches of fresh snow needed for the bluebird bonus
};
const SKI_TIERS = [
  [90, 'epic', 'Epic Powder'], [75, 'great', 'Great'], [50, 'fair', 'Fair'], [0, 'rough', 'Rough'],
];
function skiTier(score, holdRisk) {
  for (const [min, k, t] of SKI_TIERS) if (score >= min) return { k, t: k === 'rough' && holdRisk ? 'Hold Risk' : t };
  return { k: 'rough', t: 'Rough' };
}
function dayByIndex(fc, i) { return fc.days[i]; }
function skiScore(fc, d, zid) {
  const z = zoneById(zid), zd = d.zones[zid];
  if (!isNum(zd.snow)) return null;
  const hourly = fc.near && d.i < NEAR_STORE_DAYS && nearIdxs(fc, d.date, 9, 16).length >= 5 && fc.near.zones[zid];
  const parts = [];
  let fresh, dayT, rain, cloud = NaN, daySnow, slr = zd.slr, est = !hourly;

  if (hourly) {
    const Z = fc.near.zones[zid];
    const prevDate = d.i > 0 ? fc.days[d.i - 1].date : new Date(new Date(d.date + 'T12:00:00Z').getTime() - 86400e3).toISOString().slice(0, 10);
    const freshIdx = [...nearIdxs(fc, prevDate, 18, 24), ...nearIdxs(fc, d.date, 0, 12)];
    const dayIdx = nearIdxs(fc, d.date, 9, 16);
    const f = modelSum(Z, freshIdx, 'snow'); fresh = f ? f.v : 0;
    const fs = modelSum(Z, freshIdx, 'swe'); if (f && fs && fs.v > 0.05) slr = f.v / fs.v;
    const ds = modelSum(Z, dayIdx, 'snow'); daySnow = ds ? ds.v : 0;
    const pr = modelSum(Z, [...freshIdx, ...dayIdx], 'p'), sw = modelSum(Z, [...freshIdx, ...dayIdx], 'swe');
    rain = pr && sw ? Math.max(0, pr.v - sw.v) : 0;
    dayT = mean(dayIdx.map((j) => Z.T[j]));
    if (Z.cloud) cloud = mean(dayIdx.map((j) => Z.cloud[j]));
  } else {
    const prev = d.i > 0 ? fc.days[d.i - 1].zones[zid].snow : 0;
    fresh = 0.5 * (isNum(prev) ? prev : 0) + 0.5 * zd.snow;
    daySnow = 0.3 * zd.snow;
    rain = isNum(zd.rain) ? zd.rain * 0.6 : 0;
    dayT = isNum(zd.tHi) && isNum(zd.tLo) ? zd.tLo + 0.65 * (zd.tHi - zd.tLo) : zd.tMean;
  }
  if (!isNum(dayT)) dayT = isNum(zd.tMean) ? zd.tMean : 28;

  // 1) fresh snow
  const pFresh = SKI.FRESH_MAX * (1 - Math.exp(-Math.max(0, fresh) / SKI.FRESH_K));
  parts.push({ k: 'fresh', v: pFresh, t: fresh >= 0.5 ? `${fmtIn(fresh)}" fresh overnight + morning` : fresh >= 0.1 ? 'A trace of fresh snow' : 'No fresh snow' });
  // 2) storm cycle
  let storm = 0;
  for (let k = 1; k <= 3; k++) { const p = fc.days[d.i - k]; if (p && isNum(p.zones[zid].snow)) storm += p.zones[zid].snow; }
  const pStorm = SKI.STORM_MAX * (1 - Math.exp(-storm / SKI.STORM_K));
  if (pStorm >= 0.05) parts.push({ k: 'storm', v: pStorm, t: `${fmtIn(storm)}" in the 3 days before` });
  // 3) temperature
  let pT;
  if (dayT < 5) pT = 0; else if (dayT < 15) pT = 0.5; else if (dayT <= 28) pT = 1.0;
  else if (dayT <= 32) pT = 0.5; else if (dayT <= 36) pT = -0.5; else pT = -1.5;
  parts.push({ k: 'temp', v: pT, t: `${Math.round(dayT)}°F daytime${dayT < 5 ? ' (bitter cold)' : dayT > 32 ? ' (warm, soft or wet)' : dayT > 28 ? ' (good)' : dayT >= 15 ? ' (ideal)' : ' (cold)'}` });
  // 4) snow quality of the fresh snow
  if (fresh >= 1 && isNum(slr)) {
    const pQ = slr >= 14 ? 0.5 : slr < 8 ? -0.5 : 0;
    if (pQ) parts.push({ k: 'quality', v: pQ, t: slr >= 14 ? 'Light, dry powder' : 'Heavy, wet snow' });
  }
  // 5) freezing level vs this zone
  if (isNum(d.freezingFt)) {
    const rel = d.freezingFt - z.elevFt;
    const pF = rel <= -1000 ? 0.5 : rel > 500 ? -0.5 : 0;
    if (pF) parts.push({ k: 'freeze', v: pF, t: `Freezing level ${fmtFt(d.freezingFt)} (${pF > 0 ? 'well below' : 'above'} ${z.name})` });
  }
  // 6) rain
  if (rain >= 0.02) {
    const pR = -2 * Math.min(1, rain / 0.3);
    parts.push({ k: 'rain', v: pR, t: `${rain.toFixed(2)}" rain overnight or during the day` });
  }
  // 7) wind at the summit during lift hours
  const g = d.summitOpsGust, amber = state.settings.windAmber, red = state.settings.windRed;
  let pW = 0;
  if (isNum(g)) {
    if (g >= red + 15) pW = -4.0;
    else if (g >= red) pW = -3.0;
    else if (g >= amber) pW = -1.5 * (g - amber) / Math.max(1, red - amber) - 0.3;
    else if (g >= amber - 10) pW = -0.3 * (g - (amber - 10)) / 10;
  }
  if (pW <= -0.05) parts.push({ k: 'wind', v: pW, t: `Summit gusts ${Math.round(g)} mph${g >= red ? ' (lift holds likely)' : g >= amber ? ' (hold risk up top)' : ''}` });
  // 8) sky / visibility
  let pSky;
  if (isNum(cloud)) {
    pSky = 1.0 * (1 - cloud / 100) - (daySnow >= 3 ? 0.5 : 0);
    parts.push({ k: 'sky', v: pSky, t: cloud < 30 ? 'Mostly sunny' : cloud < 70 ? 'Partly cloudy' : daySnow >= 3 ? 'Snowing hard, low visibility' : 'Overcast, flat light' });
    if (fresh >= SKI.BLUEBIRD_FRESH && cloud < 40) parts.push({ k: 'bluebird', v: 1.0, t: 'Bluebird after the dump' });
  } else {
    pSky = 0.5 - (daySnow >= 3 ? 0.5 : 0);
    parts.push({ k: 'sky', v: pSky, t: 'Sky unknown this far out (neutral)' });
  }

  const raw = SKI.BASE + sumOf(parts.map((p) => p.v));
  // components are worked in 0-10 points; the score is shown 0-100 (x10, whole numbers)
  const score = Math.round(clamp(raw, 0, 10) * 10);
  const hold = isNum(g) && g >= red;
  const tier = skiTier(score, hold);
  // one-line summary from the biggest positive and negative factors
  const lc = (t) => t.charAt(0).toLowerCase() + t.slice(1);
  const pos = parts.filter((p) => p.v > 0.2 && p.k !== 'sky' || p.v > 0.6).sort((a, b) => b.v - a.v).slice(0, 2).map((p) => lc(p.t));
  const neg = parts.filter((p) => p.v < -0.2).sort((a, b) => a.v - b.v).slice(0, 2).map((p) => lc(p.t));
  let summary = pos.length ? pos.join(' + ') : 'Nothing special';
  if (neg.length) summary += `; held back by ${neg.join(' and ')}`;
  summary = summary.charAt(0).toUpperCase() + summary.slice(1) + '.';
  return { score, tier, parts, summary, est, conf: zd.conf, fresh, hold };
}
function skiBadge(r, i, extra = '') {
  if (!r) return '';
  return `<span class="ss ss-${r.tier.k}${extra}" role="button" tabindex="0" data-ss="${i}" aria-label="Ski Score ${r.score} out of 100, ${r.tier.t}. Tap for breakdown">${r.score}</span>`;
}
function openSkiBreakdown(i) {
  const fc = state.fc, d = fc.days[i], zid = state.settings.zone;
  const zids = state.settings.view === 'near' && state.settings.compare ? ['mid'] : [zid];
  const r = skiScore(fc, d, zids[0]); if (!r) return;
  const l = dateLabel(d.date, d.i);
  $('#ssTitle').innerHTML = `${l.dow} ${l.md} · ${zoneById(zids[0]).name} <span class="ss ss-${r.tier.k}">${r.score}</span> <b class="ss-tier t-${r.tier.k}">${r.tier.t}</b>`;
  $('#ssSummary').textContent = r.summary;
  $('#ssParts').innerHTML = `<dt>Starting point</dt><dd>${Math.round(SKI.BASE * 10)}</dd>` +
    r.parts.map((p) => `<dt>${esc(p.t)}</dt><dd class="${p.v >= 0 ? 'pos' : 'neg'}">${p.v >= 0 ? '+' : ''}${Math.round(p.v * 10)}</dd>`).join('') +
    `<dt><b>Ski Score (0-100)</b></dt><dd><b>${r.score}</b></dd>`;
  $('#ssNote').textContent = (r.est ? 'Estimated from daily totals (no hourly data this far out). ' : '') +
    `Forecast confidence ${isNum(r.conf) ? r.conf + '%' : '-'}. Wind is scored at the summit because that's what closes upper lifts.`;
  $('#ssDlg').showModal();
}
function bindSkiBadges(root) {
  root.querySelectorAll('[data-ss]').forEach((b) => {
    const go = (e) => { e.stopPropagation(); e.preventDefault(); openSkiBreakdown(+b.dataset.ss); };
    b.addEventListener('click', go);
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') go(e); });
  });
}

// ---------- Snowpack & Outlook ----------
const zoneById = (id) => RESORT.zones.find((z) => z.id === id) || RESORT.zones[1];
const depthScale = (fromFt, toFt) => clamp(1 + DEPTH_GRADIENT_PER_KFT * (toFt - fromFt) / 1000, 0.5, 1.6);
function shortDate(d) { return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); }

function startDepth(fc, zid) {
  const z = zoneById(zid), today = fc.nowKey.slice(0, 10);
  const ov = state.settings.depthOverride;
  if (ov && isNum(ov.depth) && daysBetween(ov.date, today) <= OVERRIDE_MAX_DAYS) {
    const from = zoneById(ov.zone);
    const scaled = from.id === zid ? '' : `, scaled to ${z.name}`;
    return { depth: ov.depth * depthScale(from.elevFt, z.elevFt), src: 'override',
      label: `Your entry: ${ov.depth}" at ${from.name} on ${shortDate(ov.date)}${scaled}` };
  }
  const obs = fc.snowpackObs || {};
  if (obs.snotel && isNum(obs.snotel.depth)) {
    return { depth: obs.snotel.depth * depthScale(SNOTEL.elevFt, z.elevFt), src: 'snotel',
      label: `SNOTEL ${SNOTEL.name}: ${Math.round(obs.snotel.depth)}" at 5,380 ft on ${shortDate(obs.snotel.date)}, scaled to ${z.elevFt.toLocaleString('en-US')} ft` };
  }
  if (obs.model && isNum(obs.model[zid])) {
    return { depth: obs.model[zid], src: 'model', label: 'Weather model estimate (rough). Tap Set to enter the resort\'s reported depth.' };
  }
  return { depth: 0, src: 'none', label: 'No snow depth data. Tap Set to enter today\'s depth from the snow report.' };
}

function projectSnowpack(fc, zid, d0) {
  let base = d0;
  return fc.days.map((d) => {
    const z = d.zones[zid];
    const nw = isNum(z.snow) ? Math.max(0, z.snow) : 0;
    const row = { date: d.date, i: d.i, base, nw, total: base + nw, conf: z.conf, tier: z.tier };
    const tm = isNum(z.tMean) ? z.tMean : 28;
    const melt = tm > 32 ? (MELT_DDF * (tm - 32)) / PACK_DENSITY : 0;
    const rainLoss = isNum(z.rain) ? z.rain * RAIN_DEPTH_LOSS : 0;
    row.loss = Math.min(base + nw * NEW_SNOW_SETTLE, melt + rainLoss);
    base = Math.max(0, base * (1 - PACK_COMPACTION) + nw * NEW_SNOW_SETTLE - melt - rainLoss);
    return row;
  });
}

function smoothPath(pts) {
  if (pts.length < 2) return '';
  const f = (p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  let d = `M${f(pts[0])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${f(c1)} ${f(c2)} ${f(p2)}`;
  }
  return d;
}

const sp = { rows: [], sel: 0, colW: 10, n: 0, yTop: 12, bound: false };
const SP = { H: 230, TOP: 10, BOT: 24, AXL: 30, AXR: 36, ZOOM_COL: 30 };
const TIER_ALPHA = { high: 1, med: 0.85, low: 0.65, trend: 0.45 };

function renderSnowpack(fc, zid) {
  const st = startDepth(fc, zid);
  const rows = projectSnowpack(fc, zid, st.depth);
  for (const r of rows) {
    r.floor = Math.min(st.depth, r.base);      // part of today's pack still on the ground
    r.accum = Math.max(0, r.base - r.floor);    // settled snow added by storms since today
  }
  for (const r of rows) r.ski = skiScore(fc, fc.days[r.i], zid);
  const ranked = rows.filter((r) => r.ski).sort((a, b) => b.ski.score - a.ski.score);
  const topSet = new Set(ranked.filter((r) => r.ski.score >= 75).slice(0, 5).map((r) => r.i));
  for (const r of rows) r.top = topSet.has(r.i);
  sp.rows = rows; sp.n = rows.length; sp.start = st.depth;
  sp.sel = clamp(sp.sel, 0, rows.length - 1);

  $('#spStartVal').innerHTML = `${Math.round(st.depth)}<span>"</span>`;
  $('#spStartZone').textContent = `${zoneById(zid).name} snow depth now`;
  $('#spStartSrc').textContent = st.label;
  $('#spStartCard').classList.toggle('needs', st.src === 'none' || st.src === 'model');

  // tiles
  const peak = rows.reduce((a, r) => (r.total > a.total ? r : a), rows[0]);
  const end = rows[rows.length - 1];
  const wk = rows[Math.min(6, rows.length - 1)];
  const t = (lbl, v, sub, conf) => `<div class="tile"><div class="lbl">${lbl}</div>${badge(conf)}
    <div class="val">${Math.round(v)}<span>"</span></div><div class="rng">${sub}</div></div>`;
  $('#spTiles').innerHTML =
    t('Peak depth', peak.total, `${dateLabel(peak.date, peak.i).dow} ${shortDate(peak.date)}`, peak.conf) +
    t(`Day ${rows.length}`, end.total, `${shortDate(end.date)}, ${end.total >= st.depth ? '+' : ''}${Math.round(end.total - st.depth)}" vs now`, end.conf) +
    t('In 7 days', wk.total, `${shortDate(wk.date)}`, wk.conf) +
    t('New snow', sumOf(rows.map((r) => r.nw)), `${rows.length}-day total`, Math.round(mean(rows.map((r) => r.conf))));

  // zoom buttons
  document.querySelectorAll('#spZoom button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.zoom === state.settings.spZoom)));
  drawSnowpackChart();
}

// Y range: keep the existing pack to a ~20% slice at the bottom and give ~80% to new snow.
function spScale(rows, start) {
  const floorMin = Math.min(start, ...rows.map((r) => r.base));
  const maxT = Math.max(floorMin, ...rows.map((r) => r.total));
  const newSpan = Math.max(12, maxT - floorMin) * 1.06;  // at least 12" of headroom for new snow
  let yMin = floorMin - Math.max(4, newSpan / 4);        // base slice = 20% of the plot
  if (yMin < 6) yMin = 0;                                // little or no base: plain zero-based axis
  yMin = Math.max(0, Math.floor(yMin));
  let yTop = floorMin + newSpan;
  const raw = (yTop - yMin) / 4;
  const step = [1, 2, 3, 4, 6, 8, 12, 18, 24, 36, 48, 72].find((v) => v >= raw) || 96;
  yTop = Math.ceil(yTop / step) * step;
  const ticks = [];
  const minGap = (yTop - yMin) * 0.09;                   // keep tick labels clear of the bottom label
  for (let g = Math.ceil(yMin / step) * step; g <= yTop; g += step) {
    if (g === 0 || g - yMin >= minGap) ticks.push(g);
  }
  return { yMin, yTop, step, ticks, floorMin };
}

function drawSnowpackChart() {
  const rows = sp.rows, n = rows.length; if (!n) return;
  const scroll = $('#spScroll'), plot = $('#spPlot');
  const zoom = state.settings.spZoom === 'zoom';
  const avail = scroll.clientWidth || 300;
  sp.colW = zoom ? SP.ZOOM_COL : avail / n;
  const W = sp.colW * n, H = SP.H, top = SP.TOP, bot = SP.BOT;
  const sc = spScale(rows, sp.start);
  const { yMin, yTop, step } = sc;
  sp.scale = sc;
  const plotH = H - top - bot;
  const y = (v) => top + plotH * (1 - (clamp(v, yMin, yTop) - yMin) / (yTop - yMin));
  const yc = (c) => top + plotH * (1 - c / 100);
  const bw = Math.max(3, Math.min(sp.colW * (zoom ? 0.62 : 0.72), 22));

  scroll.classList.toggle('zoom', zoom);
  plot.setAttribute('width', W.toFixed(0));
  plot.setAttribute('height', H);
  plot.setAttribute('viewBox', `0 0 ${W.toFixed(1)} ${H}`);

  let s = '';
  for (const g of sc.ticks) s += `<line x1="0" x2="${W}" y1="${y(g).toFixed(1)}" y2="${y(g).toFixed(1)}" class="sp-grid"/>`;
  // tier bands along the bottom
  rows.forEach((r, i) => {
    s += `<rect x="${(i * sp.colW).toFixed(1)}" y="${H - bot + 1}" width="${(sp.colW + 0.5).toFixed(1)}" height="3" class="sp-tier t-${r.tier}"/>`;
  });
  s += `<rect id="spSelBand" x="0" y="${top - 4}" width="${sp.colW.toFixed(1)}" height="${H - top - bot + 4}" class="sp-sel"/>`;
  rows.forEach((r, i) => {
    const x = i * sp.colW + (sp.colW - bw) / 2;
    const a = TIER_ALPHA[r.tier] || 1;
    const yf = y(r.floor), yb = y(r.base), yt = y(r.total), bA = (0.55 + 0.45 * a).toFixed(2);
    if (r.floor > yMin + 0.05) s += `<rect x="${x.toFixed(1)}" y="${yf.toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - bot - yf).toFixed(1)}" class="sp-base" opacity="${bA}"/>`;
    if (r.accum >= 0.25) s += `<rect x="${x.toFixed(1)}" y="${yb.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.8, yf - yb).toFixed(1)}" class="sp-accum" opacity="${bA}"/>`;
    if (r.nw >= 0.25) s += `<rect x="${x.toFixed(1)}" y="${yt.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, yb - yt).toFixed(1)}" rx="${Math.min(2, bw / 3).toFixed(1)}" class="sp-new" opacity="${a}"${r.tier === 'trend' ? ' stroke-dasharray="2 2"' : ''}/>`;
  });
  // axis break: zigzag across the bottom of the bars when the axis doesn't start at 0
  if (yMin > 0) {
    const yz = H - bot - 7;
    let zz = `M0,${yz}`;
    for (let x = 0; x <= W + 6; x += 6) zz += ` L${(x + 3).toFixed(1)},${yz - 3} L${(x + 6).toFixed(1)},${yz}`;
    s += `<path d="${zz}" class="sp-break-bg"/><path d="${zz}" class="sp-break"/>`;
  }
  // best ski days: marker above the bar (top 5 days scoring 75+)
  rows.forEach((r) => {
    if (!r.top) return;
    const cx = r.i * sp.colW + sp.colW / 2, cy = Math.max(top + 4, y(r.total) - 7);
    s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${zoom ? 4.5 : 3.2}" class="sp-best ss-${r.ski.tier.k}"/>`;
    if (zoom) s += `<text x="${cx.toFixed(1)}" y="${(cy - 7).toFixed(1)}" text-anchor="middle" class="sp-best-t">${r.ski.score}</text>`;
  });
  // confidence line
  const pts = rows.filter((r) => isNum(r.conf)).map((r) => [r.i * sp.colW + sp.colW / 2, yc(r.conf)]);
  s += `<path d="${smoothPath(pts)}" class="sp-conf"/>`;
  s += `<circle id="spSelDot" r="4" class="sp-dot" cx="-10" cy="-10"/>`;
  // x labels
  let lastMonth = '';
  rows.forEach((r, i) => {
    const d = new Date(r.date + 'T12:00:00');
    const mon = d.toLocaleDateString('en-US', { month: 'short' });
    const x = i * sp.colW + sp.colW / 2;
    if (zoom) {
      const lbl = i === 0 ? 'Now' : String(d.getDate());
      s += `<text x="${x.toFixed(1)}" y="${H - 6}" class="sp-x${d.getDay() === 0 || d.getDay() === 6 ? ' we' : ''}" text-anchor="middle">${lbl}</text>`;
      if (mon !== lastMonth && i > 0) s += `<text x="${(i * sp.colW + 2).toFixed(1)}" y="${top + 10}" class="sp-mon">${mon}</text>`;
    } else if (i % 7 === 0) {
      s += `<text x="${(i * sp.colW + 1).toFixed(1)}" y="${H - 6}" class="sp-x">${i === 0 ? 'Now' : mon + ' ' + d.getDate()}</text>`;
    }
    lastMonth = mon;
  });
  plot.innerHTML = s;

  // fixed axes
  let l = '', rr = '';
  for (const g of sc.ticks) l += `<text x="${SP.AXL - 4}" y="${(y(g) + 4).toFixed(1)}" text-anchor="end">${g}"</text>`;
  if (yMin > 0) {
    const yb0 = H - bot;
    l += `<text x="${SP.AXL - 4}" y="${(yb0 + 4).toFixed(1)}" text-anchor="end" class="ax-min">${Math.round(yMin)}"</text>`;
    l += `<path d="M${SP.AXL - 9},${yb0 - 6} l6,-5 M${SP.AXL - 9},${yb0 - 2} l6,-5" class="ax-break"/>`;
  } else {
    l += `<text x="${SP.AXL - 4}" y="${(H - bot + 4).toFixed(1)}" text-anchor="end">0"</text>`;
  }
  for (const c of [0, 25, 50, 75, 100]) rr += `<text x="4" y="${(yc(c) + 4).toFixed(1)}">${c}%</text>`;
  $('#spAxisL').innerHTML = l; $('#spAxisR').innerHTML = rr;
  $('#spAxisL').setAttribute('viewBox', `0 0 ${SP.AXL} ${H}`);
  $('#spAxisR').setAttribute('viewBox', `0 0 ${SP.AXR} ${H}`);
  $('#spAxisNote').innerHTML = yMin > 0
    ? `<b>Base ${Math.round(sp.start)}"</b> on the ground today. The scale starts at ${Math.round(yMin)}" (not 0) so new snow stands out.`
    : `<b>Base ${Math.round(sp.start)}"</b> on the ground today.`;
  $('#spHint').textContent = zoom
    ? 'Swipe sideways to scroll. Tap a day for details.'
    : 'Drag a finger across the chart to see each day.';

  bindSnowpackEvents();
  spSelect(sp.sel, true);
}

function spSelect(i, keepScroll) {
  const r = sp.rows[i]; if (!r) return;
  sp.sel = i;
  const H = SP.H, top = SP.TOP, bot = SP.BOT;
  const band = document.getElementById('spSelBand');
  if (band) band.setAttribute('x', (i * sp.colW).toFixed(1));
  const dot = document.getElementById('spSelDot');
  if (dot && isNum(r.conf)) {
    dot.setAttribute('cx', (i * sp.colW + sp.colW / 2).toFixed(1));
    dot.setAttribute('cy', (top + (H - top - bot) * (1 - r.conf / 100)).toFixed(1));
  }
  const l = dateLabel(r.date, r.i);
  const t = tierOf(isNum(r.conf) ? r.conf : 0);
  $('#spCallout').innerHTML = `
    <div class="co-date">${l.dow === 'Today' || l.dow === 'Tmrw' ? l.dow + ', ' : new Date(r.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }) + ' '}${l.md}<span class="co-badges">${r.ski ? skiBadge(r.ski, r.i, ' sm') : ''}<span class="badge t-${t.k}">${t.t} ${isNum(r.conf) ? r.conf : '-'}%</span></span></div>
    <div class="co-grid">
      <div><b>${Math.round(r.base)}"</b>Base${r.accum >= 1 ? ` <i>(+${Math.round(r.accum)}")</i>` : ''}</div>
      <div class="plus">+</div>
      <div class="new"><b>${fmtIn(r.nw)}"</b>New snow</div>
      <div class="plus">=</div>
      <div class="tot"><b>${Math.round(r.total)}"</b>Total</div>
    </div>`;
  bindSkiBadges($('#spCallout'));
  if (!keepScroll && state.settings.spZoom === 'zoom') {
    const sc = $('#spScroll'), x = i * sp.colW;
    if (x < sc.scrollLeft + sp.colW) sc.scrollLeft = x - sp.colW;
    else if (x > sc.scrollLeft + sc.clientWidth - 2 * sp.colW) sc.scrollLeft = x - sc.clientWidth + 2 * sp.colW;
  }
  positionCallout();
}

function positionCallout() {
  const co = $('#spCallout'), sc = $('#spScroll'), wrap = $('#spWrap');
  const x = SP.AXL + sp.sel * sp.colW + sp.colW / 2 - sc.scrollLeft;
  const visible = x >= SP.AXL - 2 && x <= wrap.clientWidth - SP.AXR + 2;
  const w = co.offsetWidth, maxL = wrap.clientWidth - w;
  co.style.left = clamp(x - w / 2, 0, Math.max(0, maxL)).toFixed(0) + 'px';
  const caret = $('#spCaret');
  caret.style.left = clamp(x - 6, 6, wrap.clientWidth - 18).toFixed(0) + 'px';
  caret.style.top = (co.offsetHeight - 7) + 'px';
  caret.style.opacity = visible ? '1' : '0';
}

function bindSnowpackEvents() {
  if (sp.bound) return;
  sp.bound = true;
  const plot = $('#spPlot'), sc = $('#spScroll');
  let scrubbing = false, down = null;
  const idxAt = (e) => {
    const r = plot.getBoundingClientRect();
    return clamp(Math.floor((e.clientX - r.left) / sp.colW), 0, sp.n - 1);
  };
  plot.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY };
    if (state.settings.spZoom !== 'zoom') {
      scrubbing = true;
      try { plot.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      spSelect(idxAt(e), true);
    }
  });
  plot.addEventListener('pointermove', (e) => {
    if (scrubbing || e.pointerType === 'mouse') {
      const i = idxAt(e);
      if (i !== sp.sel) spSelect(i, true);
    }
  });
  const end = (e) => {
    if (state.settings.spZoom === 'zoom' && down && e.type === 'pointerup' &&
      Math.abs(e.clientX - down.x) < 10 && Math.abs(e.clientY - down.y) < 10) spSelect(idxAt(e), true);
    scrubbing = false; down = null;
  };
  plot.addEventListener('pointerup', end);
  plot.addEventListener('pointercancel', end);
  sc.addEventListener('scroll', positionCallout, { passive: true });
  document.querySelectorAll('#spZoom button').forEach((b) => b.addEventListener('click', () => {
    state.settings.spZoom = b.dataset.zoom; saveSettings();
    document.querySelectorAll('#spZoom button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    drawSnowpackChart();
    if (state.settings.spZoom === 'zoom') spSelect(sp.sel, false);
  }));
  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (state.settings.view === 'extended') drawSnowpackChart(); }, 150); });
}

function initDepthDialog() {
  const dlg = $('#depthDlg');
  $('#spSetBtn').addEventListener('click', () => {
    const ov = state.settings.depthOverride;
    $('#depthVal').value = ov && isNum(ov.depth) ? ov.depth : '';
    $('#depthZone').value = ov ? ov.zone : 'mid';
    dlg.showModal();
  });
  $('#depthClear').addEventListener('click', () => {
    state.settings.depthOverride = null; saveSettings(); dlg.close('clear'); render();
  });
  dlg.addEventListener('close', () => {
    if (dlg.returnValue !== 'save') return;
    const v = parseFloat($('#depthVal').value);
    if (!isNum(v) || v < 0 || v > 600) return;
    state.settings.depthOverride = { depth: v, zone: $('#depthZone').value, date: localKey(new Date()).slice(0, 10) };
    saveSettings(); render();
  });
}

function initTabBar() {
  document.querySelectorAll('#tabBar [data-tab]').forEach((b) => b.addEventListener('click', () => {
    const t = b.dataset.tab;
    if (t === 'report') { closeParking(); openReport(); return; }
    if (t === 'parking') { closeReport(); openParking(); return; }
    if (t !== 'settings') { closeReport(); closeParking(); }
    const go = (view, after) => {
      if (state.settings.view !== view) { state.settings.view = view; saveSettings(); renderViewSwitch(); renderZoneTabs(); render(); }
      setTimeout(after, 30);
    };
    if (t === 'forecast') {
      if (state.settings.view === 'extended') go('grid', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
      else window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (t === 'snowpack') {
      go('extended', () => { const c = document.querySelector('.sp-card'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    } else if (t === 'about') {
      const card = $('#aboutCard');
      card.querySelector('details').open = true;
      // scroll so the card's top sits just under the sticky header and nav
      const nav = document.querySelector('.sticky-nav'), top = nav ? nav.getBoundingClientRect().bottom : 140;
      window.scrollTo({ top: window.scrollY + card.getBoundingClientRect().top - top - 8, behavior: 'smooth' });
    } else if (t === 'settings') {
      $('#settingsBtn').click();
    }
  }));
}

function renderViewSwitch() {
  const v = state.settings.view;
  document.querySelectorAll('#viewSwitch button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === v)));
  $('#viewGrid').hidden = v !== 'grid';
  $('#viewNear').hidden = v !== 'near';
  $('#viewExtended').hidden = v !== 'extended';
  const open = typeof REP !== 'undefined' && REP.open ? 'report' : typeof PK !== 'undefined' && PK.open ? 'parking' : 'forecast';
  document.querySelectorAll('#tabBar [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === open));
}
function initViewSwitch() {
  document.querySelectorAll('#viewSwitch button').forEach((b) => b.addEventListener('click', () => {
    if (state.settings.view === b.dataset.view) return;
    state.settings.view = b.dataset.view; saveSettings();
    renderViewSwitch(); renderZoneTabs(); render();
    window.scrollTo({ top: 0 });
  }));
  renderViewSwitch();
}

// ---------- Main load ----------
let loading = false;
async function refresh() {
  if (loading) return;
  loading = true;
  $('#refreshBtn').classList.add('spin');
  try {
    const [det, upper, ensE, ensG, nws, snotel, mdepth, snotelH] = await Promise.allSettled([
      fetchDeterministic(),
      fetchJSON(upperURL()),
      fetchEnsemble('ecmwf_ifs025', 15),
      fetchEnsemble('gfs05', 35),
      fetchNWS(),
      fetchSnotel(),
      fetchModelDepth(),
      fetchSnotelHourly(),
    ]);
    const val = (r) => (r.status === 'fulfilled' ? r.value : null);
    const raw = { det: val(det), upper: val(upper), ensE: val(ensE), ensG: val(ensG), nws: val(nws) };
    if (!raw.det && !raw.ensE && !raw.ensG) {
      const why = det.reason ? det.reason.message : 'network';
      throw new Error(why);
    }
    const fc = buildForecast(raw);
    const prevObs = state.fc && state.fc.snowpackObs;
    fc.snowpackObs = {
      snotel: val(snotel) || (prevObs && prevObs.snotel && daysBetween(prevObs.snotel.date, fc.nowKey.slice(0, 10)) <= 2 ? prevObs.snotel : null),
      model: val(mdepth) || (prevObs && prevObs.model) || null,
      snotel24: val(snotelH) || null,
    };
    const missing = [];
    if (!raw.det) missing.push('short-range models');
    if (!raw.ensE) missing.push('ECMWF ensemble');
    if (!raw.ensG) missing.push('days 16-35');
    if (!raw.nws || !raw.nws.grid) missing.push('NWS');
    state.fc = fc;
    try { localStorage.setItem(LS.cache, JSON.stringify(fc)); } catch (e) { /* quota */ }
    render();
    renderUpdated(fc);
    setStatus(missing.length ? `Some sources didn't load: ${missing.join(', ')}. Showing what's available.` : '', missing.length ? 'warn' : '');
  } catch (e) {
    console.error(e);
    if (state.fc) {
      renderUpdated(state.fc, 'offline copy');
      setStatus(`Couldn't reach the forecast servers. Showing the saved forecast from ${new Date(state.fc.builtAt).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`, 'warn');
    } else {
      setStatus(`Couldn't load the forecast (${e.message}). Check your connection and tap refresh.`, 'err');
      $('#updated').textContent = 'No forecast loaded';
    }
  } finally {
    loading = false;
    $('#refreshBtn').classList.remove('spin');
  }
}

function initSettings() {
  const dlg = $('#settings');
  $('#settingsBtn').addEventListener('click', () => {
    $('#setZone').value = state.settings.zone;
    $('#setAmber').value = state.settings.windAmber;
    $('#setRed').value = state.settings.windRed;
    dlg.showModal();
  });
  dlg.addEventListener('close', () => {
    if (dlg.returnValue !== 'save') return;
    const a = +$('#setAmber').value, r = +$('#setRed').value;
    state.settings.zone = $('#setZone').value; state.settings.compare = false;
    if (a > 0) state.settings.windAmber = a;
    if (r > 0) state.settings.windRed = Math.max(r, state.settings.windAmber);
    saveSettings(); renderZoneTabs(); render();
  });
  $('#clearCache').addEventListener('click', async () => {
    localStorage.removeItem(LS.cache); localStorage.removeItem(LS.point);
    if (window.caches) for (const k of await caches.keys()) if (k.startsWith('sf-data')) await caches.delete(k);
    dlg.close('clear'); refresh();
  });
}

function initInstallHint() {
  const standalone = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (!standalone && ios && !localStorage.getItem(LS.hint)) {
    $('#installHint').hidden = false;
    $('#installClose').addEventListener('click', () => { $('#installHint').hidden = true; localStorage.setItem(LS.hint, '1'); });
  }
}

function init() {
  $('#ver').textContent = 'v' + APP_VERSION;
  $('#resortName').textContent = RESORT.name;
  renderZoneTabs();
  initViewSwitch();
  initDepthDialog();
  initTabBar();
  document.querySelectorAll('#blockSize button').forEach((b) => b.addEventListener('click', () => {
    state.settings.blockHrs = +b.dataset.hrs; saveSettings(); render();
  }));
  initSettings();
  initInstallHint();
  $('#refreshBtn').addEventListener('click', refresh);

  // Instant paint from the last saved forecast, then refresh in the background.
  try {
    const cached = JSON.parse(localStorage.getItem(LS.cache) || 'null');
    if (cached && cached.days && cached.days.length) {
      state.fc = cached;
      render();
      const age = renderUpdated(cached, 'saved');
      if (age > 6 * 3600e3) setStatus('Saved forecast is more than 6 hours old. Updating...', 'warn');
    } else {
      $('#days').innerHTML = '<div class="skeleton"></div>'.repeat(5);
    }
  } catch (e) { /* ignore bad cache */ }

  refresh();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.fc && Date.now() - state.fc.builtAt > 30 * 60e3) refresh();
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch((e) => console.warn('SW failed', e));
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
// Node exports: used by tests and by the daily forecast audit (audit/audit.mjs), so the audit runs the app's own math.
if (typeof module !== 'undefined') {
  module.exports = {
    buildForecast, snowHour, confidenceScore, tierOf, RESORT, SNOTEL, DET_MODELS,
    fetchJSON, fetchDeterministic, fetchEnsemble, upperURL, omParams, localKey, toF, toIn, quantile, median, isNum, clamp,
  };
}
