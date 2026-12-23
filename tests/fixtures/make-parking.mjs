// Builds a made-up 14-day parking log and writes app/data/parking.json for UI tests. Run: node tests/fixtures/make-parking.mjs [empty]
import { writeFileSync, mkdirSync } from 'node:fs';
import { updateLog, summarize, readFeed } from '../../parking/parking.mjs';
const lot = (name, status, at) => ({ name, otherType: 'PARKING', openingStatus: status, lastModified: at, messagePoi: { data: [{ language: 'en_US', data: '' }] } });
const feed = (lots) => ({ data: [{ others: lots }] });
const now = new Date();
let log = null;
const pac = (d, hm) => { const s = new Date(d); const off = 8; return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), +hm.slice(0, 2) + off, +hm.slice(3))).toISOString(); };
if (process.argv[2] !== 'empty') {
  // tracked for the last 10 days; Main fills most days, Sunrise on weekends, HRM once
  for (let i = 9; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 864e5); const dow = new Date(pac(d, '12:00')).getUTCDay();
    const we = dow === 0 || dow === 6;
    const steps = [[ '05:03', [lot('Main Lot', 'OPEN', pac(d, '05:03')), lot('Sunrise Lot', 'FORECAST', pac(d, '05:03')), lot('Hood River Meadows Lot', 'FORECAST', pac(d, '05:03')), lot('Twilight Lot', 'FORECAST', pac(d, '05:03')), lot('Nordic Lot', 'OPEN', pac(d, '05:03'))]]];
    if (i % 4 !== 2) { const t = we ? `08:${String(40 + (i % 3) * 5).padStart(2, '0')}` : `${i % 2 ? '10' : '09'}:${String(10 + i * 4).padStart(2, '0')}`; steps.push([t, [lot('Main Lot', 'CLOSED', pac(d, t)), lot('Sunrise Lot', 'OPEN', pac(d, t))]]); steps.push(['13:45', [lot('Main Lot', 'OPEN', pac(d, '13:45'))]]); }
    if (we) steps.push(['10:25', [lot('Sunrise Lot', 'CLOSED', pac(d, '10:25')), lot('Hood River Meadows Lot', 'OPEN', pac(d, '10:25'))]]);
    if (i === 3) steps.push(['11:50', [lot('Hood River Meadows Lot', 'CLOSED', pac(d, '11:50'))]]);
    for (const [hm, lots] of steps) { if (new Date(pac(d, hm)) > now) continue; ({ log } = updateLog(log, readFeed(feed(lots)), new Date(pac(d, hm)))); }
  }
}
const sum = summarize(log || { events: [] }, now);
sum.fetched = now.toISOString();
mkdirSync(new URL('../../app/data/', import.meta.url), { recursive: true });
writeFileSync(new URL('../../app/data/parking.json', import.meta.url), JSON.stringify(sum));
console.log('parking fixture:', sum.days.filter((d) => d.tracked).length, 'tracked days; main', JSON.stringify(sum.stats.main));
