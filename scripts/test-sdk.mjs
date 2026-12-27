// Test the three z-ai services from Node, exactly as the API routes use them.
import ZAI from "z-ai-web-dev-sdk";
import fs from "fs";

async function main() {
  const zai = await ZAI.create();
  console.log("SDK created ok");

  // 1. LLM translation
  const t0 = Date.now();
  const completion = await zai.chat.completions.create({
    messages: [
      { role: "assistant", content: 'You are a translator. Reply with STRICT JSON only: {"source":"<iso code>","translation":"<translated text>"}' },
      { role: "user", content: 'Translate to Chinese (中文). The utterance is expected to be in English. Utterance: """Where is the nearest subway station?"""' },
    ],
    thinking: { type: "disabled" },
  });
  console.log("LLM ok in", Date.now() - t0, "ms:", JSON.stringify(completion.choices?.[0]?.message?.content));

  // 2. TTS
  const t1 = Date.now();
  const res = await zai.audio.tts.create({
    input: "你好，很高兴认识你。我们开始对话吧。",
    voice: "tongtong",
    speed: 1.0,
    response_format: "wav",
    stream: false,
  });
  const ab = await res.arrayBuffer();
  const buf = Buffer.from(new Uint8Array(ab));
  fs.writeFileSync("/tmp/test-tts.wav", buf);
  console.log("TTS ok in", Date.now() - t1, "ms, bytes:", buf.length);

  // 3. ASR on that WAV
  const t2 = Date.now();
  const b64 = buf.toString("base64");
  const asrRes = await zai.audio.asr.create({ file_base64: b64 });
  console.log("ASR ok in", Date.now() - t2, "ms:", JSON.stringify(asrRes.text));
}

main().catch((e) => {
  console.error("SDK TEST FAILED:", e?.message || e);
  process.exit(1);
});
