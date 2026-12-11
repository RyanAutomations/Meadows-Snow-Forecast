// Unit tests for the forecast audit (no network). Run: node tests/audit.test.mjs
import assert from 'node:assert/strict';
import { actualsFromHourly, reconstructFromPreviousRuns, pairScore, buildPairs, buildReport, CFG } from '../audit/audit.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };
const hours = (date, fn) => Array.from({ length: 24 }, (_, h) => ({ t: `${date}T${String(h).padStart(2, '0')}:00`, v: fn(h) }));

test('6" storm: depth gain counts, with precipitation', () => {
  const dep = [...hours('2026-12-01', () => 20), ...hours('2026-12-02', (h) => 20 + Math.min(6, h / 2)), ...hours('2026-12-03', () => 25)];
  const pre = [...hours('2026-12-01', () => 10), ...hours('2026-12-02', (h) => 10 + h * 0.03), ...hours('2026-12-03', () => 10.7)];
  const a = actualsFromHourly(dep, pre);
  assert.equal(a['2026-12-02'].newSnow, 6);
  assert.equal(a['2026-12-03'].newSnow, 0);   // settling day
});
test('1" wobble with no precipitation is sensor noise', () => {
  const dep = [...hours('2026-12-01', () => 20), ...hours('2026-12-02', (h) => (h % 5 === 0 ? 22 : 20))];
  const pre = [...hours('2026-12-01', () => 10), ...hours('2026-12-02', () => 10)];
  assert.equal(actualsFromHourly(dep, pre)['2026-12-02'].newSnow, 0);
});
test('single-hour spike is smoothed away', () => {
  const dep = [...hours('2026-12-01', () => 20), ...hours('2026-12-02', (h) => (h === 10 ? 35 : 20))];
  const pre = [...hours('2026-12-01', () => 10), ...hours('2026-12-02', (h) => 10 + h * 0.01)];
  assert.equal(actualsFromHourly(dep, pre)['2026-12-02'].newSnow, 0);
});
test('reconstruction: median of models through the app snow math', () => {
  const time = Array.from({ length: 48 }, (_, i) => `2026-12-0${1 + Math.floor(i / 24)}T${String(i % 24).padStart(2, '0')}:00`);
  const mk = (p) => ({ json: { hourly_units: { temperature_2m_previous_day1: '°F', precipitation_previous_day1: 'inch' }, hourly: { time, temperature_2m_previous_day1: time.map(() => 20), precipitation_previous_day1: time.map(() => p) } } });
  const r = reconstructFromPreviousRuns([mk(0.01), mk(0.02), mk(0.04)], 1);
  // 20°F -> ratio 13.2:1 (app SLR table, between 14 at 18°F and 12 at 23°F); 24 h x 0.02" x 13.2 = 6.34"
  assert.ok(Math.abs(r["2026-12-01"][1].snow - 6.34) < 0.05, r['2026-12-01'][1].snow);
  assert.equal(r['2026-12-01'][1].n, 3);
});
test('pair scoring', () => {
  assert.deepEqual(pairScore(0, 0, 0, 0), { hit: true, inRange: true, amount: 1 });
  const big = pairScore(4, 8, 3, 6);
  assert.equal(big.hit, true); assert.equal(big.inRange, false); assert.equal(big.amount, 0.5);
  assert.equal(pairScore(3, 0, 1, 5).hit, false);
});
test('app snapshots override reconstructed history; future and pre-season dates skipped', () => {
  const recon = { '2026-12-05': { 1: { snow: 2, lo: 1, hi: 3, conf: 90 }, 3: { snow: 5, lo: 2, hi: 8, conf: 70 } }, '2026-10-20': { 1: { snow: 1 } } };
  const snaps = [{ issuedDate: '2026-12-04', days: [{ date: '2026-12-05', base: { snow: 4, lo: 3, hi: 6, conf: 92 } }, { date: '2026-12-12', base: { snow: 9 } }] }];
  const act = { '2026-12-05': { newSnow: 4, depthPeak: 30 }, '2026-10-20': { newSnow: 1 } };
  const pairs = buildPairs(snaps, recon, act, '2026-12-10');
  assert.equal(pairs.length, 2);
  const p1 = pairs.find((p) => p.lead === 1);
  assert.equal(p1.src, 'app'); assert.equal(p1.f, 4);
  const rep = buildReport(pairs, act, '2026-12-10');
  assert.equal(rep.headline.d1to3.n, 2);
  assert.equal(rep.headline.d1to3.fromApp, 1);
  assert.equal(rep.recent[0].f1, 4);
  assert.ok(rep.headline.d1to3.rating > 0 && rep.headline.d1to3.rating <= 100);
  assert.equal(rep.stormHeadline.d1to3.n, 2);   // both pairs are 1"+ days
});
test('perfect forecasts rate 100', () => {
  const recon = {}, act = {};
  for (let i = 1; i <= 9; i++) { const d = `2026-12-0${i}`; recon[d] = { 1: { snow: i % 3 ? 0 : 5, lo: 0, hi: 6 } }; act[d] = { newSnow: i % 3 ? 0 : 5 }; }
  assert.equal(buildReport(buildPairs([], recon, act, '2026-12-20'), act, '2026-12-20').headline.d1to3.rating, 100);
});
console.log(`\n${passed} audit tests passed (weights ${JSON.stringify(CFG.weights)})`);
