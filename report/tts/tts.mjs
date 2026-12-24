// Report narration (v1.12.0). Runs in the Pages deploy workflow after report/fetch-report.mjs.
// Reads app/data/report.json, turns the short report and the full weather narrative into one MP3 with
// Kokoro-82M (open model, Apache-2.0, runs on the build machine's CPU: no API, no key, no cost),
// and adds an `audio` block to report.json with the file name and per-paragraph timings for highlighting.
// Cache: the narration is keyed by a hash of its exact script + voice settings. If the live site already
// has audio for that hash, the live MP3 is copied into this deploy and nothing is generated.
// Two steps so the 700 MB model runtime is only installed when a new recording is needed:
//   node tts.mjs check     -> reuses the live MP3 if the narration is unchanged; outputs need=true|false
//   node tts.mjs generate  -> builds the MP3 (run only when need=true, after `npm ci`)
// A failed build is remembered by hash (report.json `audioFailed`), so the same report isn't retried every
// 15 minutes; a new report, or a manual run with force, tries again.
// Outputs (GITHUB_OUTPUT): need=true|false, audio_changed=true|false.

import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const TTS = {
  voice: process.env.KOKORO_VOICE || 'af_bella',   // af_bella: energetic US female (af_heart: smoother, top-rated)
  speed: Number(process.env.KOKORO_SPEED || 1.05),
  model: 'onnx-community/Kokoro-82M-v1.0-ONNX',
  dtype: 'q8',
  rate: 24000,
  gapSentence: 0.18,   // seconds of silence between sentences
  gapPara: 0.5,        // between paragraphs
  bitrate: '56k',      // mono MP3, about 0.4 MB per minute
  file: 'report-audio.mp3',
  live: 'https://ryanautomations.github.io/Meadows-Snow-Forecast/data/',
};
const APP_DATA = new URL('../../app/data/', import.meta.url);

const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, "'")
  .replace(/&ldquo;|&rdquo;/g, '"').replace(/&mdash;/g, ' - ').replace(/&ndash;/g, '-').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const plain = (html) => decode(String(html || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// Paragraphs exactly as the Report tab shows them: each non-empty <p>; if there are none, the whole block.
// (app/report.js highlights `.rep-today p` (or `.rep-today`) then `.rep-narr p`, skipping empty ones.)
export function paragraphs(html) {
  const ps = [...String(html || '').matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => plain(m[1])).filter(Boolean);
  if (ps.length) return ps;
  const t = plain(html);
  return t ? [t] : [];
}

// Same clean-up the phone voice used: "5:12AM:" -> "5:12 AM.", "9am-4pm" -> "9 AM to 4 PM", shouting -> normal case
export function speakable(t) {
  return t
    .replace(/(\d)(?::(\d\d))?\s*(a|p)\.?m\.?\b/gi, (m0, h, mm, ap) => `${h}${mm ? ':' + mm : ''} ${ap.toUpperCase()}M`)
    .replace(/(\d(?::\d\d)? [AP]M)\s*[-\u2013]\s*(\d)/g, '$1 to $2')
    .replace(/^(\d{1,2}:\d\d [AP]M):/, '$1.')
    .replace(/\b(HRE)\b/g, 'H R E').replace(/\bHRM\b/g, 'H R M').replace(/\bMHM\b/g, 'Meadows')
    .replace(/\b([A-Z]{2,}(?:[ '-]+[A-Z]{2,}){2,})\b/g, (m) => m.toLowerCase())   // ALL-CAPS runs of 3+ words
    .replace(/\s+/g, ' ').trim();
}
export function sentences(t) {
  const out = []; let cur = '';
  for (const part of t.split(/(?<=[.!?])\s+/)) {
    if ((cur + ' ' + part).length > 240 && cur) { out.push(cur); cur = part; } else cur = cur ? `${cur} ${part}` : part;
  }
  if (cur) out.push(cur);
  return out;
}

// Script: chunks of text, each tagged with the paragraph index it belongs to (-1 = spoken heading, no highlight)
export function script(rep) {
  const today = paragraphs(rep.today), narr = paragraphs(rep.report);
  const paras = [...today, ...narr];
  const chunks = [];
  paras.forEach((p, i) => {
    if (i === today.length && narr.length) chunks.push({ p: -1, text: 'Weather report.' });
    for (const s of sentences(speakable(p))) chunks.push({ p: i, text: s });
  });
  return { paras: paras.length, chunks };
}
export const narrationHash = (chunks) => createHash('sha1')
  .update(JSON.stringify([TTS.model, TTS.dtype, TTS.voice, TTS.speed, TTS.gapSentence, TTS.gapPara, chunks])).digest('hex').slice(0, 16);

// Render all chunks with `synth(text) -> Float32Array @ 24 kHz`, add pauses, and time each paragraph.
export async function render(chunks, synth) {
  const parts = []; let t = 0; const segs = [];
  for (let k = 0; k < chunks.length; k++) {
    const c = chunks[k];
    const pcm = await synth(c.text);
    const start = t; t += pcm.length / TTS.rate; parts.push(pcm);
    const last = segs[segs.length - 1];
    if (c.p >= 0) { if (last && last.p === c.p) last.end = +t.toFixed(3); else segs.push({ p: c.p, start: +start.toFixed(3), end: +t.toFixed(3) }); }
    if (k < chunks.length - 1) {
      const gap = chunks[k + 1].p !== c.p ? TTS.gapPara : TTS.gapSentence;
      parts.push(new Float32Array(Math.round(gap * TTS.rate))); t += gap;
    }
  }
  const pcm = new Float32Array(parts.reduce((n, a) => n + a.length, 0));
  let o = 0; for (const a of parts) { pcm.set(a, o); o += a.length; }
  return { pcm, segments: segs, duration: +(pcm.length / TTS.rate).toFixed(3) };
}

export function encodeMp3(pcm, outPath) {
  const raw = join(tmpdir(), `narr-${process.pid}.f32`);
  writeFileSync(raw, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', String(TTS.rate), '-ac', '1', '-i', raw,
      '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '24000', '-ac', '1', '-codec:a', 'libmp3lame', '-b:a', TTS.bitrate, outPath]);
  } finally { rmSync(raw, { force: true }); }
}

async function kokoroSynth() {
  const { env } = await import('@huggingface/transformers');
  env.cacheDir = fileURLToPath(new URL('./.model-cache/', import.meta.url));
  const { KokoroTTS } = await import('kokoro-js');
  const t0 = Date.now();
  const tts = await KokoroTTS.from_pretrained(TTS.model, { dtype: TTS.dtype, device: 'cpu' });
  console.log(`model loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return async (text) => (await tts.generate(text, { voice: TTS.voice, speed: TTS.speed })).audio;
}

const setOutput = (k, v) => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); console.log(`${k}=${v}`); };

async function fetchJSON(url, ms = 20000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function check(rep, repPath, hash) {
  const mp3 = new URL(TTS.file, APP_DATA);
  let prev = null;
  try { prev = await fetchJSON(`${TTS.live}report.json?t=${Date.now()}`); } catch (e) { console.log('no live report:', e.message); }
  if (prev && prev.audio && prev.audio.hash === hash) {
    try {
      const res = await fetch(`${TTS.live}${TTS.file}?v=${hash}`, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      writeFileSync(mp3, Buffer.from(await res.arrayBuffer()));
      rep.audio = prev.audio; writeFileSync(repPath, JSON.stringify(rep));
      console.log(`narration unchanged (${hash}); reused the live MP3`);
      return false;
    } catch (e) { console.log('live MP3 not reusable:', e.message); }
  }
  if (prev && prev.audioFailed && prev.audioFailed.hash === hash && process.env.FORCE !== 'true') {
    rep.audioFailed = prev.audioFailed; writeFileSync(repPath, JSON.stringify(rep));
    console.log(`narration for ${hash} already failed at ${prev.audioFailed.at}; not retrying (phone voice fallback)`);
    return false;
  }
  return true;
}

async function generate(rep, repPath, hash, chunks, paras) {
  const mp3 = new URL(TTS.file, APP_DATA);
  try {
    const t0 = Date.now();
    const synth = await kokoroSynth();
    const out = await render(chunks, synth);
    encodeMp3(out.pcm, fileURLToPath(mp3));
    rep.audio = { hash, src: `data/${TTS.file}?v=${hash}`, duration: out.duration, voice: TTS.voice, speed: TTS.speed, paras, segments: out.segments, generated: new Date().toISOString() };
    delete rep.audioFailed;
    writeFileSync(repPath, JSON.stringify(rep));
    const kb = Math.round(readFileSync(mp3).length / 1024);
    console.log(`narration built: ${chunks.length} chunks, ${Math.round(out.duration)} s of audio, ${kb} KB, ${Math.round((Date.now() - t0) / 1000)} s to build, voice ${TTS.voice}`);
    return true;
  } catch (e) {
    console.log('::warning::narration failed; the app will use the phone voice:', (e && e.stack) || e);
    delete rep.audio; rep.audioFailed = { hash, at: new Date().toISOString(), error: String((e && e.message) || e).slice(0, 200) };
    writeFileSync(repPath, JSON.stringify(rep));
    rmSync(mp3, { force: true });
    return false;
  }
}

async function main() {
  const cmd = process.argv[2] || 'check';
  const repPath = new URL('report.json', APP_DATA);
  if (!existsSync(repPath)) { console.log('no report.json; nothing to read'); setOutput('need', 'false'); setOutput('audio_changed', 'false'); return; }
  const rep = JSON.parse(readFileSync(repPath, 'utf8'));
  const { paras, chunks } = script(rep);
  const hash = narrationHash(chunks);
  if (!chunks.length) { delete rep.audio; writeFileSync(repPath, JSON.stringify(rep)); setOutput('need', 'false'); setOutput('audio_changed', 'false'); return; }
  if (cmd === 'check') { const need = await check(rep, repPath, hash); setOutput('need', String(need)); if (!need) setOutput('audio_changed', 'false'); return; }
  if (cmd === 'generate') { setOutput('audio_changed', String(await generate(rep, repPath, hash, chunks, paras))); return; }
  throw new Error(`unknown command ${cmd} (use check or generate)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
