// Measure the remaining voices (douji, luodo, jam) with rate-limit-friendly pauses.
import ZAI from "z-ai-web-dev-sdk";
import fs from "fs";

const VOICES = ["douji", "luodo", "jam"];
const ZH_PHRASE = "今天天气很好，我们在公园里散步，聊一聊接下来的安排。";
const EN_PHRASE = "Hello, this is a test of the translated voice speaking on your behalf.";

function parseWav(buf) {
  let offset = 12, sampleRate = 0, channels = 0, data = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "fmt ") { channels = buf.readUInt16LE(offset + 10); sampleRate = buf.readUInt32LE(offset + 12); }
    else if (id === "data") { data = buf.subarray(offset + 8, Math.min(offset + 8 + size, buf.length)); break; }
    offset += 8 + size + (size % 2);
  }
  return { sampleRate, channels, data };
}
function toFloat(pcm16, ch) {
  const n = Math.floor(pcm16.length / 2 / ch);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = pcm16.readInt16LE(i * 2 * ch) / 32768;
  return out;
}
function medianF0(pcm, srcRate) {
  const p16 = pcm;
  const frameLen = Math.floor(0.04 * 16000);
  const minLag = Math.floor(16000 / 350), maxLag = Math.floor(16000 / 70);
  const step = Math.floor(frameLen / 2);
  const pitches = [];
  for (let s = 0; s + frameLen <= p16.length; s += step) {
    const f = p16.subarray(s, s + frameLen);
    let e = 0;
    for (let i = 0; i < f.length; i++) e += f[i] * f[i];
    if (Math.sqrt(e / f.length) < 0.015) continue;
    let mean = 0;
    for (let i = 0; i < f.length; i++) mean += f[i];
    mean /= f.length;
    let bestLag = -1, bestCorr = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let c = 0;
      for (let i = 0; i + lag < f.length; i++) c += (f[i] - mean) * (f[i + lag] - mean);
      c /= f.length - lag;
      if (c > bestCorr) { bestCorr = c; bestLag = lag; }
    }
    if (bestLag > 0 && bestCorr > 0.0015) pitches.push(16000 / bestLag);
  }
  if (pitches.length < 5) return null;
  pitches.sort((a, b) => a - b);
  return Math.round(pitches[Math.floor(pitches.length / 2)]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ttsWithRetry(zai, args, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      return await zai.audio.tts.create(args);
    } catch (e) {
      const msg = String(e.message || e);
      if (msg.includes("429") && i < tries - 1) {
        console.log("  rate limited, waiting 15s...");
        await sleep(15000);
        continue;
      }
      throw e;
    }
  }
}

async function main() {
  const zai = await ZAI.create();
  fs.mkdirSync("/tmp/voices", { recursive: true });
  const results = JSON.parse(fs.readFileSync("/tmp/voices/measurements.json", "utf8"));

  for (const voice of VOICES) {
    const entry = results[voice] || { errors: [] };
    entry.errors = [];
    for (const [lang, phrase] of [["zh", ZH_PHRASE], ["en", EN_PHRASE]]) {
      try {
        const res = await ttsWithRetry(zai, { input: phrase, voice, speed: 1.0, response_format: "wav", stream: false });
        const buf = Buffer.from(new Uint8Array(await res.arrayBuffer()));
        fs.writeFileSync(`/tmp/voices/${voice}-${lang}.wav`, buf);
        const wav = parseWav(buf);
        const f0 = medianF0(toFloat(wav.data, wav.channels), wav.sampleRate);
        entry[lang] = { f0, sampleRate: wav.sampleRate, bytes: buf.length };
        if (lang === "zh") entry.zhF0 = f0;
        console.log(JSON.stringify({ voice, lang, f0, bytes: buf.length }));
      } catch (e) {
        entry.errors.push(`${lang}: ${String(e.message || e).slice(0, 120)}`);
        console.log(`${voice} ${lang} FAILED: ${String(e.message || e).slice(0, 100)}`);
      }
      await sleep(4000);
    }
    results[voice] = entry;
  }
  fs.writeFileSync("/tmp/voices/measurements.json", JSON.stringify(results, null, 2));
  console.log("\nUpdated. zhF0 summary:");
  for (const [v, e] of Object.entries(results)) console.log(v, "zh:", e.zhF0, "en:", e.en?.f0 ?? "ERR");
}

main().catch((e) => { console.error("FAILED:", e?.message || e); process.exit(1); });
