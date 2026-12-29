// Measure median F0 of each built-in TTS voice + probe language support.
// Usage: node scripts/measure-voices.mjs
import ZAI from "z-ai-web-dev-sdk";
import fs from "fs";

const VOICE_IDS = ["tongtong", "chuichui", "xiaochen", "kazi", "douji", "luodo", "jam"];
const ZH_PHRASE = "今天天气很好，我们在公园里散步，聊一聊接下来的安排。";
const EN_PHRASE = "Hello, this is a test of the translated voice speaking on your behalf.";
const ES_PHRASE = "Hola, así suena la voz traducida al español.";

function parseWav(buf) {
  if (buf.toString("ascii", 0, 4) !== "RIFF") throw new Error("not wav");
  let offset = 12;
  let sampleRate = 0, channels = 0, bits = 0, data = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "fmt ") {
      channels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      bits = buf.readUInt16LE(offset + 22);
    } else if (id === "data") {
      const end = Math.min(offset + 8 + size, buf.length);
      data = buf.subarray(offset + 8, end);
      break;
    }
    offset += 8 + size + (size % 2);
  }
  return { sampleRate, channels, bits, data };
}

function toFloat(pcm16, channels) {
  const n = Math.floor(pcm16.length / 2 / channels);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = pcm16.readInt16LE(i * 2 * channels) / 32768;
  }
  return out;
}

function resampleTo16k(input, srcRate) {
  if (srcRate === 16000) return input;
  const ratio = srcRate / 16000;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const p = i * ratio;
    const i0 = Math.floor(p);
    const i1 = Math.min(i0 + 1, input.length - 1);
    out[i] = input[i0] * (1 - (p - i0)) + input[i1] * (p - i0);
  }
  return out;
}

function medianF0(pcm, srcRate) {
  const pcm16 = resampleTo16k(pcm, srcRate);
  const frameLen = Math.floor(0.04 * 16000);
  const minLag = Math.floor(16000 / 350);
  const maxLag = Math.floor(16000 / 70);
  const step = Math.floor(frameLen / 2);
  const pitches = [];
  for (let start = 0; start + frameLen <= pcm16.length; start += step) {
    const frame = pcm16.subarray(start, start + frameLen);
    let energy = 0;
    for (let i = 0; i < frame.length; i++) energy += frame[i] * frame[i];
    energy = Math.sqrt(energy / frame.length);
    if (energy < 0.015) continue;
    let mean = 0;
    for (let i = 0; i < frame.length; i++) mean += frame[i];
    mean /= frame.length;
    let bestLag = -1, bestCorr = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i + lag < frame.length; i++) corr += (frame[i] - mean) * (frame[i + lag] - mean);
      corr /= frame.length - lag;
      if (corr > bestCorr) { bestCorr = corr; bestLag = lag; }
    }
    if (bestLag > 0 && bestCorr > 0.0015) pitches.push(16000 / bestLag);
  }
  if (pitches.length < 5) return null;
  pitches.sort((a, b) => a - b);
  return Math.round(pitches[Math.floor(pitches.length / 2)]);
}

async function main() {
  const zai = await ZAI.create();
  fs.mkdirSync("/tmp/voices", { recursive: true });
  const results = {};

  for (const voice of VOICE_IDS) {
    const entry = { zh: null, en: null, es: null, errors: [] };
    for (const [lang, phrase] of [["zh", ZH_PHRASE], ["en", EN_PHRASE], ["es", ES_PHRASE]]) {
      try {
        const res = await zai.audio.tts.create({
          input: phrase, voice, speed: 1.0, response_format: "wav", stream: false,
        });
        const buf = Buffer.from(new Uint8Array(await res.arrayBuffer()));
        fs.writeFileSync(`/tmp/voices/${voice}-${lang}.wav`, buf);
        const wav = parseWav(buf);
        const f0 = medianF0(toFloat(wav.data, wav.channels), wav.sampleRate);
        entry[lang] = { f0, sampleRate: wav.sampleRate, bytes: buf.length };
        if (lang === "zh") entry.zhF0 = f0;
      } catch (e) {
        entry.errors.push(`${lang}: ${String(e.message || e).slice(0, 160)}`);
      }
    }
    results[voice] = entry;
    console.log(JSON.stringify({ voice, zhF0: entry.zhF0, en: entry.en?.f0 ?? "ERR", es: entry.es?.f0 ?? "ERR", errors: entry.errors }));
  }
  fs.writeFileSync("/tmp/voices/measurements.json", JSON.stringify(results, null, 2));
  console.log("\nDone. Results in /tmp/voices/measurements.json");
}

main().catch((e) => { console.error("MEASURE FAILED:", e?.message || e); process.exit(1); });
