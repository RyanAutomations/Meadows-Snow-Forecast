// Parking lot log (v1.11.0). Runs in the Pages deploy workflow (Node 22, no dependencies).
// Reads Mt. Hood Meadows' parking lot status feed (the JSON behind the "Parking Lots" section of
// skihood.com/mountain-report). The feed only has the current status plus the time it last changed,
// so every poll appends status changes to parking/data/log.json (committed), and the last 14 days
// are summarized into app/data/parking.json (deployed only).
// Outputs for the workflow (GITHUB_OUTPUT): parking_changed=true|false.

import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PARK = {
  api: 'https://www.skihood.com/api/weather/poi?include=Parking%20Lots',
  tz: 'America/Los_Angeles',
  keepDays: 60,
  showDays: 14,
  // Display order and short names. Feed names are matched loosely so a rename doesn't break the log.
  lots: [
    { key: 'main', name: 'Main Lot', short: 'Main', match: /^main/i },
    { key: 'sunrise', name: 'Sunrise Lot', short: 'Sunrise', match: /sunrise/i },
    { key: 'hrm', name: 'Hood River Meadows Lot', short: 'HRM', match: /hood river|hrm/i },
    { key: 'twilight', name: 'Twilight Lot', short: 'Twilight', match: /twilight/i },
    { key: 'nordic', name: 'Nordic Lot', short: 'Nordic', match: /nordic/i },
  ],
  // A lot counts as full when the resort marks it Closed during the day (5 AM to 7 PM), or its note says full.
  dayStart: 5 * 60, dayEnd: 19 * 60,
};
const UA = 'Mozilla/5.0 (Meadows Snow personal app; +https://github.com/RyanAutomations/Meadows-Snow-Forecast)';

const lotKey = (name) => (PARK.lots.find((l) => l.match.test(name || '')) || {}).key || null;
const msgOf = (o) => {
  const d = o && o.messagePoi && Array.isArray(o.messagePoi.data) ? o.messagePoi.data : [];
  const en = d.find((x) => x.language === 'en_US') || d[0];
  return en && typeof en.data === 'string' ? en.data.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
};
export const isFull = (e) => e.status === 'CLOSED' || /\bfull\b|capacity/i.test(e.msg || '');
// The resort's note carries the real time ("At capacity at 8:24AM"); its change stamp can be 20+ minutes later.
export function noteMin(msg) {
  const m = String(msg || '').match(/\b(\d{1,2}):(\d{2})\s*([AP])\.?M\b/i);
  if (!m) return null;
  let h = +m[1] % 12; if (/p/i.test(m[3])) h += 12;
  return h * 60 + +m[2];
}
export const label = (e) => (isFull(e) ? 'Full' : e.status === 'OPEN' ? 'Open' : e.status === 'FORECAST' ? 'Standby'
  : e.status ? e.status[0] + e.status.slice(1).toLowerCase() : '-');

// Local date and minutes since midnight in the resort's time zone
export function local(iso) {
  const d = new Date(iso);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: PARK.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: (+p.hour) * 60 + (+p.minute) };
}

// Pull the lots out of the feed
export function readFeed(json) {
  const out = [];
  for (const sector of (json && json.data) || []) {
    for (const o of sector.others || []) {
      if (o.otherType && o.otherType !== 'PARKING') continue;
      const key = lotKey(o.name);
      if (!key) continue;
      out.push({ key, status: o.openingStatus || o.openingStatusCompl || null, cs: o.custom_status ?? null, msg: msgOf(o), at: o.lastModified || null });
    }
  }
  return out;
}

// Append one event per lot whenever its status, note, or change time differs from the last one logged.
export function updateLog(log, lots, now = new Date()) {
  log = log && Array.isArray(log.events) ? log : { v: 1, events: [] };
  const seen = now.toISOString();
  let changed = false;
  for (const l of lots) {
    const at = l.at ? new Date(l.at).toISOString() : null;
    const last = [...log.events].reverse().find((e) => e.key === l.key);
    if (last && last.status === l.status && last.msg === l.msg && (at == null || last.at === at)) continue;
    log.events.push({ key: l.key, status: l.status, cs: l.cs, msg: l.msg, at: at || seen, seen });
    changed = true;
  }
  const cutoff = now.getTime() - PARK.keepDays * 864e5;
  const before = log.events.length;
  log.events = log.events.filter((e) => new Date(e.at).getTime() >= cutoff || e === [...log.events].reverse().find((x) => x.key === e.key));
  if (log.events.length !== before) changed = true;
  log.events.sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));
  return { log, changed };
}

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// Per day and lot: first time it went full during the day, and when it reopened after that.
export function summarize(log, now = new Date(), lots = null) {
  const today = local(now.toISOString()).date;
  const days = [];
  for (let i = PARK.showDays - 1; i >= 0; i--) days.push(local(new Date(now.getTime() - i * 864e5).toISOString()).date);
  const uniq = [...new Set(days)];
  const evs = (log && log.events) || [];
  const firstSeen = evs.length ? local(evs.reduce((m, e) => (e.seen < m ? e.seen : m), evs[0].seen)).date : today;

  const byDay = uniq.map((date) => {
    const out = { date, tracked: date >= firstSeen, lots: {} };
    for (const L of PARK.lots) {
      const es = evs.filter((e) => e.key === L.key);
      // status in effect at the start of the day = last event before it
      const dayEvs = es.filter((e) => local(e.at).date === date);
      let filled = null, reopened = null;
      for (const e of dayEvs) {
        const stamp = local(e.at).min, nt = noteMin(e.msg);
        const t = nt != null && nt <= stamp + 5 && nt >= stamp - 180 ? nt : stamp;
        if (filled == null && isFull(e) && t >= PARK.dayStart && t <= PARK.dayEnd) filled = t;
        else if (filled != null && reopened == null && e.status === 'OPEN' && !isFull(e) && t > filled) reopened = t;
      }
      out.lots[L.key] = { filled: filled == null ? null : hhmm(filled), reopened: reopened == null ? null : hhmm(reopened) };
    }
    return out;
  });

  // Current status per lot
  const current = PARK.lots.map((L) => {
    const live = lots && lots.find((x) => x.key === L.key);
    const last = live || [...evs].reverse().find((e) => e.key === L.key);
    if (!last) return null;
    return { key: L.key, name: L.short, full: L.name, label: label(last), status: last.status, msg: last.msg || '', since: last.at ? new Date(last.at).toISOString() : null };
  }).filter(Boolean);

  // Simple trend numbers for each lot over the tracked days
  const stats = {};
  for (const L of PARK.lots) {
    const tracked = byDay.filter((d) => d.tracked);
    const fills = tracked.map((d) => d.lots[L.key].filled).filter(Boolean).map((s) => +s.slice(0, 2) * 60 + +s.slice(3));
    const avg = fills.length ? Math.round(fills.reduce((a, b) => a + b, 0) / fills.length) : null;
    stats[L.key] = { tracked: tracked.length, filled: fills.length, avg: avg == null ? null : hhmm(avg), earliest: fills.length ? hhmm(Math.min(...fills)) : null };
  }
  return { v: 1, today, firstTracked: firstSeen, lots: PARK.lots.map(({ key, short, name }) => ({ key, short, name })), current, days: byDay, stats };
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
const setOutput = (k, v) => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); console.log(`${k}=${v}`); };

async function main() {
  const logPath = new URL('./data/log.json', import.meta.url);
  mkdirSync(new URL('./data/', import.meta.url), { recursive: true });
  mkdirSync(new URL('../app/data/', import.meta.url), { recursive: true });
  let log = existsSync(logPath) ? JSON.parse(readFileSync(logPath, 'utf8')) : null;
  let lots = null, changed = false, fetched = null;
  try {
    lots = readFeed(await getJSON(PARK.api));
    if (!lots.length) throw new Error('no parking lots in feed');
    ({ log, changed } = updateLog(log, lots));
    fetched = new Date().toISOString();
    console.log('parking:', lots.map((l) => `${l.key}=${l.status}${l.msg ? ' "' + l.msg + '"' : ''} @${l.at}`).join(' | '));
  } catch (e) {
    console.log('parking fetch failed:', e.message);
    log = log || { v: 1, events: [] };
  }
  if (changed) writeFileSync(logPath, JSON.stringify(log, null, 1));
  const sum = summarize(log, new Date(), lots);
  sum.fetched = fetched;
  writeFileSync(new URL('../app/data/parking.json', import.meta.url), JSON.stringify(sum));
  setOutput('parking_changed', String(changed));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
