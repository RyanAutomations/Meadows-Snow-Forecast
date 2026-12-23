// Unit tests for parking/parking.mjs (no network). Run: node tests/parking.test.mjs
import assert from 'node:assert/strict';
import { readFeed, updateLog, summarize, local, isFull } from '../parking/parking.mjs';

const lot = (id, name, status, at, msg = '') => ({ id, name, type: 'OTHER', otherType: 'PARKING', openingStatus: status, custom_status: status === 'OPEN' ? 1 : 2, lastModified: at, messagePoi: { data: [{ language: 'en_US', data: msg }] } });
const feed = (lots) => ({ data: [{ name: 'Parking Lots', others: lots }] });
let n = 0; const t = (name, fn) => { fn(); n++; };

// Real shape seen 2026-12-23 05:03
const f1 = feed([lot('8514', 'Main Lot', 'OPEN', '2026-12-23T05:03:00.000-08:00'), lot('8517', 'Nordic Lot', 'OPEN', '2026-12-22T08:48:00.000-08:00'),
  lot('8516', 'Hood River Meadows Lot', 'FORECAST', '2026-12-23T05:03:00.000-08:00'), lot('8515', 'Sunrise Lot', 'FORECAST', '2026-12-23T05:03:00.000-08:00'),
  lot('8518', 'Twilight Lot', 'FORECAST', '2026-12-23T05:03:00.000-08:00'), { name: 'Some Lift', otherType: 'LIFT' }]);

t('feed parsed, non-parking skipped', () => assert.deepEqual(readFeed(f1).map((l) => l.key), ['main', 'nordic', 'hrm', 'sunrise', 'twilight']));
t('local time in Pacific', () => assert.deepEqual(local('2026-12-23T17:42:00Z'), { date: '2026-12-23', min: 9 * 60 + 42 }));

let { log, changed } = updateLog(null, readFeed(f1), new Date('2026-12-23T13:30:00Z'));
t('first poll logs every lot', () => { assert.equal(changed, true); assert.equal(log.events.length, 5); });
({ log, changed } = updateLog(log, readFeed(f1), new Date('2026-12-23T13:45:00Z')));
t('same status again: no change', () => { assert.equal(changed, false); assert.equal(log.events.length, 5); });

// Main fills at 9:42, Sunrise opens at 9:42, a late poll at 11:00 still records 9:42; Main reopens 14:10; next day fills 8:55 with a "Full" note
const f2 = feed([lot('8514', 'Main Lot', 'CLOSED', '2026-12-23T09:42:00.000-08:00'), lot('8515', 'Sunrise Lot', 'OPEN', '2026-12-23T09:42:00.000-08:00')]);
({ log } = updateLog(log, readFeed(f2), new Date('2026-12-23T19:00:00Z')));
const f3 = feed([lot('8514', 'Main Lot', 'OPEN', '2026-12-23T14:10:00.000-08:00')]);
({ log } = updateLog(log, readFeed(f3), new Date('2026-12-23T22:20:00Z')));
const f4 = feed([lot('8514', 'Main Lot', 'OPEN', '2026-12-24T08:55:00.000-08:00', 'Lot is FULL - please use Sunrise')]);
({ log } = updateLog(log, readFeed(f4), new Date('2026-12-24T17:30:00Z')));
const s = summarize(log, new Date('2026-12-24T18:00:00Z'), readFeed(f4));

t('fill time comes from the change time, not the late poll', () => assert.deepEqual(s.days.find((d) => d.date === '2026-12-23').lots.main, { filled: '09:42', reopened: '14:10' }));
t('a "full" note counts as full', () => assert.equal(s.days.find((d) => d.date === '2026-12-24').lots.main.filled, '08:55'));
t('lots that never filled stay empty', () => assert.equal(s.days.find((d) => d.date === '2026-12-23').lots.sunrise.filled, null));
t('14 days, oldest first, untracked days marked', () => { assert.equal(s.days.length, 14); assert.equal(s.days[13].date, '2026-12-24'); assert.equal(s.days[0].tracked, false); assert.equal(s.firstTracked, '2026-12-23'); });
t('stats: filled 2 of 2 tracked days, average 9:19', () => assert.deepEqual(s.stats.main, { tracked: 2, filled: 2, avg: '09:19', earliest: '08:55' }));
t('current status labels', () => { const m = s.current.find((c) => c.key === 'main'); assert.equal(m.label, 'Full'); assert.equal(s.current.find((c) => c.key === 'hrm').label, 'Standby'); });
t('closing at night is not a fill', () => {
  const f = feed([lot('8518', 'Twilight Lot', 'CLOSED', '2026-12-23T21:30:00.000-08:00')]);
  const r = summarize(updateLog(JSON.parse(JSON.stringify(log)), readFeed(f)).log, new Date('2026-12-24T18:00:00Z'));
  assert.equal(r.days.find((d) => d.date === '2026-12-23').lots.twilight.filled, null);
});
t('isFull', () => { assert.ok(isFull({ status: 'CLOSED' })); assert.ok(!isFull({ status: 'OPEN', msg: '' })); });
console.log(`${n} parking tests passed`);
