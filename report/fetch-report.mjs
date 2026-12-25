// Mountain report fetcher (v1.9.0). Runs in the Pages deploy workflow (Node 22, no dependencies).
// Pulls Mt. Hood Meadows' own conditions feed (the JSON behind skihood.com/mountain-report),
// keeps only what the Report tab shows, and writes app/data/report.json into the deploy artifact.
// The file is deployed, not committed, so only the latest report is ever served.
// Outputs for the workflow (GITHUB_OUTPUT): deploy=true|false, changed=true|false.

import { writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SRC = {
  api: 'https://www.skihood.com/api/weather/report?includeResortInfo=true&includeSnowInfo=true',
  webcams: 'https://www.skihood.com/api/weather/webcam',
  page: 'https://www.skihood.com/mountain-report',
  cams: 'https://www.skihood.com/mountain-report/mountain-cams',   // official webcam page (snow stake is on it)
  site: 'https://www.skihood.com/',
  live: 'https://ryanautomations.github.io/Meadows-Snow-Forecast/data/report.json',
  // Fallback if the webcam list can't be read
  snowstake: 'https://b15.hdrelay.com/camera/63cadf1f426d0a9136dc81da/snapshot',
};
const SECTIONS = ['Surface Conditions', 'Road Conditions', 'Avalanche Report', 'Nordic Center'];
const TERRAIN = ['Heather Canyon', 'Cascade', 'Vista', 'Private Reserve'];
const UA = 'Mozilla/5.0 (Meadows Snow personal app; +https://github.com/RyanAutomations/Meadows-Snow-Forecast)';

const enHtml = (item) => {
  if (!item || !Array.isArray(item.data)) return '';
  const d = item.data.find((x) => x.language === 'en_US') || item.data[0];
  return (d && typeof d.data === 'string') ? d.data.trim() : '';
};
export const plain = (html) => String(html || '')
  .replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ').trim();
const inch = (o) => (o && typeof o.countryValue === 'number' && o.countryUnit === 'INCH' ? o.countryValue
  : o && typeof o.value === 'number' && o.unit === 'CENTIMETER' ? Math.round(o.value / 2.54) : null);

// Pure transform: site JSON -> what the app needs. Exported for tests.
export function buildReport(api, webcams, now = new Date()) {
  const data = (api && api.data) || {};
  const weather = data.weather || {};
  const resortInfos = ((data.resort || {}).resortInfos) || [];
  const byTitle = (list, t) => (list || []).find((i) => (i.title || '').trim().toLowerCase() === t.toLowerCase());

  const today = enHtml((weather.weatherSkyInfos || []).find((i) => i.type === 'WEATHER_BULLETIN_OF_THE_DAY') || (weather.weatherSkyInfos || [])[0]);
  const report = enHtml(byTitle(weather.weatherPreviews, 'Weather Report') || (weather.weatherPreviews || [])[0]);
  const m = plain(report).match(/^(\d{1,2}:\d{2}\s*[AP]M)\b/i);

  const sections = SECTIONS.map((t) => ({ title: t, html: enHtml(byTitle(resortInfos, t)) })).filter((s) => plain(s.html));
  const terrain = TERRAIN.map((t) => {
    const txt = plain(enHtml(byTitle(resortInfos, t)));
    if (!txt) return null;
    const first = txt.split(/(?<=[.!])\s|\s{2,}/)[0].replace(/[.!]$/, '');
    return { name: t, status: first.length <= 24 ? first : (/^closed/i.test(txt) ? 'Closed' : /^open/i.test(txt) ? 'Open' : 'See report') };
  }).filter(Boolean);

  const zones = (((data.snow || {}).snowZones) || []).map((z) => ({
    name: z.name, ft: z.altitude && z.altitude.countryValue,
    h12: inch(z.freshSnowFallDepth12H), h24: inch(z.freshSnowFallDepth24H), h48: inch(z.freshSnowFallDepth48H),
    d7: inch(z.freshSnowFallDepth7D), depth: inch(z.snowTotalDepth), season: inch(z.snowFallDepthCompleteSeason),
    quality: z.snowQuality || null, modified: z.lastModified || null,
  }));

  const cams = (webcams && Array.isArray(webcams.data)) ? webcams.data : [];
  const stake = cams.find((c) => /snow\s*stake/i.test(c.name || ''));
  const out = {
    v: 1,
    source: SRC.page,
    today, report, posted: m ? m[1].toUpperCase().replace(/\s+/g, ' ') : null,
    sections, terrain, zones,
    snowstake: { image: (stake && stake.image) || SRC.snowstake, live: (stake && stake.url) || null },
    links: { report: SRC.page, cams: SRC.cams, site: SRC.site },   // official pages for attribution (see app/report.js OFFICIAL)
  };
  out.hash = createHash('sha1').update(JSON.stringify([out.today, out.report, out.sections, out.terrain, out.zones])).digest('hex').slice(0, 16);
  out.fetched = now.toISOString();
  return out;
}

async function getJSON(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) { last = e; await new Promise((r) => setTimeout(r, 2000 * (i + 1))); }
  }
  throw last;
}

function setOutput(k, v) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
  console.log(`${k}=${v}`);
}

async function main() {
  const outPath = new URL('../app/data/report.json', import.meta.url);
  mkdirSync(new URL('../app/data/', import.meta.url), { recursive: true });
  // Timed triggers (GitHub cron, or the outside cron via workflow_dispatch without force) deploy only on change
  const scheduled = process.env.EVENT === 'schedule' || (process.env.EVENT === 'workflow_dispatch' && process.env.FORCE !== 'true');
  let prev = null;
  try { prev = await getJSON(`${SRC.live}?t=${Date.now()}`, 1); } catch (e) { console.log('no live report yet:', e.message); }

  let rep = null;
  try {
    const api = await getJSON(SRC.api);
    let cams = null;
    try { cams = await getJSON(SRC.webcams, 2); } catch (e) { console.log('webcam list failed:', e.message); }
    rep = buildReport(api, cams);
    if (!plain(rep.report) && !plain(rep.today)) throw new Error('feed had no report text');
  } catch (e) {
    console.log('report fetch failed:', e.message);
  }

  if (!rep) {
    // Keep the last good report in the deploy so other deploys never drop it
    if (prev) { writeFileSync(outPath, JSON.stringify({ ...prev, stale: true })); console.log('kept previous report from', prev.fetched); }
    setOutput('changed', 'false');
    setOutput('deploy', scheduled ? 'false' : 'true');
    return;
  }
  const changed = !prev || prev.hash !== rep.hash;
  if (!changed && prev.fetched) rep.firstSeen = prev.firstSeen || prev.fetched;
  else rep.firstSeen = rep.fetched;
  writeFileSync(outPath, JSON.stringify(rep));
  console.log(`report ok: posted ${rep.posted || '?'}, ${rep.report.length} chars, ${rep.sections.length} sections, ${rep.zones.length} zones, hash ${rep.hash}`);
  setOutput('changed', String(changed));
  setOutput('deploy', String(!scheduled || changed));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
