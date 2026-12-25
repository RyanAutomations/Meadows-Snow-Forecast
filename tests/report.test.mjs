// Unit tests for report/fetch-report.mjs (no network). Run: node tests/report.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildReport, plain, SRC } from '../report/fetch-report.mjs';

const api = JSON.parse(readFileSync(new URL('./fixtures/report-api.json', import.meta.url)));
const cams = { data: [{ name: 'Base Area', image: 'https://x/base.jpg' }, { name: 'Snowstake', image: 'https://b15.hdrelay.com/camera/abc/snapshot', url: 'https://manage.hdrelay.com/p' }] };
const r = buildReport(api, cams, new Date('2026-12-22T14:00:00Z'));
let n = 0; const t = (name, fn) => { fn(); n++; };

t('posted time from the report lead', () => assert.equal(r.posted, '5:12AM'));
t('today blurb and long report kept as HTML', () => { assert.match(r.today, /TEST short report/); assert.match(r.report, /<strong>5:12AM/); });
t('sections in fixed order, links and junk skipped', () => assert.deepEqual(r.sections.map((s) => s.title), ['Surface Conditions', 'Road Conditions', 'Avalanche Report', 'Nordic Center']));
t('terrain status from nested HTML', () => assert.deepEqual(r.terrain, [{ name: 'Heather Canyon', status: 'Closed' }, { name: 'Cascade', status: 'Closed' }]));
t('snow zones in inches, cm converted', () => { assert.equal(r.zones[0].h24, 20); assert.equal(r.zones[0].h48, 35); assert.equal(r.zones[1].ft, 6546); });
t('snow stake from webcam list', () => assert.equal(r.snowstake.image, 'https://b15.hdrelay.com/camera/abc/snapshot'));
t('snow stake fallback without webcam list', () => assert.match(buildReport(api, null).snowstake.image, /hdrelay\.com/));
t('hash ignores fetch time', () => assert.equal(buildReport(api, cams, new Date(0)).hash, r.hash));
t('plain() strips tags and entities', () => assert.equal(plain('<p>A&amp;B&nbsp; <b>c</b></p>'), 'A&B c'));
t('empty feed gives empty text, no throw', () => { const e = buildReport({}, null); assert.equal(e.report, ''); assert.equal(e.zones.length, 0); });
t('official links shipped with the report', () => assert.deepEqual(r.links, { report: SRC.page, cams: SRC.cams, site: SRC.site }));
t('app fallback links and footer match the scraper config', () => {
  const js = readFileSync(new URL('../app/report.js', import.meta.url), 'utf8'), html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  for (const u of [SRC.page, SRC.cams, SRC.site]) assert.ok(js.includes(`'${u}'`), `report.js OFFICIAL missing ${u}`);
  assert.ok(html.includes(`href="${SRC.site}"`), 'index.html official site link');
  assert.equal((html.match(/target="_blank" rel="noopener"[^ ]/g) || []).length, 0, 'every external link has noreferrer');
});
console.log(`${n} report tests passed`);
