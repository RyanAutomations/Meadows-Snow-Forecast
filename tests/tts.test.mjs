// Unit tests for report/tts/tts.mjs with a stand-in voice (no model download). Run: node tests/tts.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, statSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { paragraphs, speakable, sentences, script, narrationHash, render, encodeMp3, TTS } from '../report/tts/tts.mjs';

let n = 0; const t = async (name, fn) => { await fn(); n++; };
const rep = {
  today: '<p>According to one of our groomers, "IT\'S SICK. IT\'S A POWDER PARADISE." Open 9am-4pm today.</p>',
  report: '<p><strong>5:12AM: </strong>Good morning, everyone! Nearly three feet fell.</p>\n<p> </p>\n<p>HRE is down. <br><br>Bus rides from HRM.</p><p><strong>SLEDDING IS NOT ALLOWED WITHIN THE MHM PERMIT AREA</strong></p>',
};

await t('paragraphs match the app (empty <p> skipped, no <p> = one block)', () => {
  assert.deepEqual(paragraphs(rep.report).length, 3);
  assert.deepEqual(paragraphs('Plain text only.'), ['Plain text only.']);
  assert.deepEqual(paragraphs('<p>&nbsp;</p>'), []);
});
await t('speakable: times, ranges, acronyms, shouting', () => {
  assert.equal(speakable('5:12AM: Good morning'), '5:12 AM. Good morning');
  assert.match(speakable('Open 9am-4pm today'), /9 AM to 4 PM/);
  assert.match(speakable('HRE is down, ride HRM'), /H R E is down, ride H R M/);
  assert.match(speakable('SLEDDING IS NOT ALLOWED WITHIN THE MHM PERMIT AREA'), /sledding is not allowed within the/i);
});
await t('long sentences split at 240 chars max', () => {
  const s = sentences(Array(30).fill('This is a short sentence.').join(' '));
  assert.ok(s.length > 1 && s.every((x) => x.length <= 240));
});
const sc = script(rep);
await t('script: today paras, spoken heading, then narrative', () => {
  assert.equal(sc.paras, 4);
  assert.equal(sc.chunks[0].p, 0);
  const h = sc.chunks.findIndex((c) => c.p === -1);
  assert.equal(sc.chunks[h].text, 'Weather report.'); assert.equal(sc.chunks[h + 1].p, 1);
});
await t('hash is stable and changes with the text or voice', () => {
  assert.equal(narrationHash(sc.chunks), narrationHash(script(rep).chunks));
  assert.notEqual(narrationHash(sc.chunks), narrationHash(script({ ...rep, today: '<p>Other</p>' }).chunks));
});
// Stand-in voice: 0.05 s of tone per character
const fake = async (text) => { const len = Math.round(text.length * 0.05 * 24000); const a = new Float32Array(len); for (let i = 0; i < len; i++) a[i] = 0.2 * Math.sin(i / 8); return a; };
const out = await render(sc.chunks, fake);
await t('segments cover each paragraph in order with pauses between', () => {
  assert.deepEqual(out.segments.map((s) => s.p), [0, 1, 2, 3]);
  for (let i = 1; i < out.segments.length; i++) assert.ok(out.segments[i].start >= out.segments[i - 1].end + TTS.gapSentence - 1e-6);
  assert.ok(Math.abs(out.segments.at(-1).end - out.duration) < 0.01);
});
await t('encodes a playable mono MP3 of the right length', () => {
  const f = join(tmpdir(), 'tts-test.mp3');
  encodeMp3(out.pcm, f);
  const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,channels:format=duration', '-of', 'json', f]).toString();
  const j = JSON.parse(probe);
  assert.equal(j.streams[0].codec_name, 'mp3'); assert.equal(j.streams[0].channels, 1);
  assert.ok(Math.abs(+j.format.duration - out.duration) < 0.3, `${j.format.duration} vs ${out.duration}`);
  assert.ok(statSync(f).size > 1000); rmSync(f);
});
console.log(`${n} tts tests passed`);
