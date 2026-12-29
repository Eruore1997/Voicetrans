// End-to-end test of the /api/interpret pipeline using pre-generated audio.
// Scenario A: Chinese speech, user language en -> speaker=them, English captions, no audio back.
// Scenario B: English speech, user language en -> speaker=me, Chinese translation + TTS audio back.
import fs from "fs";

const BASE = "http://127.0.0.1:3000";

async function interpret(name, body) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/interpret`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  const ms = Date.now() - t0;
  const summary = {
    test: name,
    httpStatus: res.status,
    ms,
    ok: data.ok,
    speaker: data.speaker,
    transcript: data.transcript,
    sourceLang: data.sourceLang,
    translated: data.translated,
    targetLang: data.targetLang,
    audioBytes: data.audio ? Buffer.from(data.audio, "base64").length : null,
    audioMime: data.audioMime,
    voiceUsed: data.voiceUsed,
    engineUsed: data.engineUsed,
    degradedNotice: data.degradedNotice,
    error: data.error,
  };
  if (data.audio) {
    const out = `/tmp/e2e-${name}.wav`;
    fs.writeFileSync(out, Buffer.from(data.audio, "base64"));
    summary.savedTo = out;
  }
  console.log(JSON.stringify(summary, null, 1));
  return data;
}

async function main() {
  // health
  const h = await fetch(`${BASE}/api/health`);
  console.log("health:", h.status, await h.text());

  const zhAudio = fs.readFileSync("/tmp/test-tts.wav").toString("base64"); // "你好，很高兴认识你。我们开始对话吧。"
  const enAudio = fs.readFileSync("/tmp/voices/jam-en.wav").toString("base64"); // English phrase

  await interpret("A-them-zh", {
    audioBase64: zhAudio,
    direction: "auto",
    myLang: "en",
    theirLang: "zh",
    voice: "tongtong",
    speed: 1,
    engine: "builtin",
  });

  await new Promise((r) => setTimeout(r, 4000));

  await interpret("B-me-en", {
    audioBase64: enAudio,
    direction: "auto",
    myLang: "en",
    theirLang: "zh",
    voice: "tongtong",
    speed: 1,
    engine: "builtin",
  });

  // interim transcribe endpoint
  await new Promise((r) => setTimeout(r, 4000));
  const t0 = Date.now();
  const tr = await fetch(`${BASE}/api/transcribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ audioBase64: zhAudio }),
  });
  console.log("transcribe:", tr.status, Date.now() - t0 + "ms", await tr.text());
}

main().catch((e) => {
  console.error("E2E FAILED:", e);
  process.exit(1);
});
