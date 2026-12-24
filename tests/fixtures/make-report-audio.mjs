// Writes app/data/report.json (made-up feed) plus app/data/report-audio.mp3 built with a stand-in voice
// (tones, 0.05 s per character) so the player can be tested without the Kokoro model. Run: node tests/fixtures/make-report-audio.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildReport } from '../../report/fetch-report.mjs';
import { script, narrationHash, render, encodeMp3, TTS } from '../../report/tts/tts.mjs';
const api = JSON.parse(readFileSync(new URL('./report-api.json', import.meta.url)));
const rep = buildReport(api, null);
const { paras, chunks } = script(rep);
const fake = async (text) => { const len = Math.round(text.length * 0.05 * 24000); const a = new Float32Array(len); for (let i = 0; i < len; i++) a[i] = 0.15 * Math.sin(i / (6 + (text.length % 5))); return a; };
const out = await render(chunks, fake);
const dir = new URL('../../app/data/', import.meta.url); mkdirSync(dir, { recursive: true });
encodeMp3(out.pcm, fileURLToPath(new URL(TTS.file, dir)));
const hash = narrationHash(chunks);
rep.audio = { hash, src: `data/${TTS.file}?v=${hash}`, duration: out.duration, voice: 'test-tone', speed: 1, paras, segments: out.segments, generated: new Date().toISOString() };
writeFileSync(new URL('report.json', dir), JSON.stringify(rep));
console.log(`fixture audio: ${out.duration.toFixed(1)} s, segments ${JSON.stringify(out.segments)}`);
