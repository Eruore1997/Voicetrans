import { NextRequest, NextResponse } from "next/server";
import { transcribeAudio, chatComplete } from "@/lib/server/zai";
import { translateUtterance } from "@/lib/server/translate";
import { speak } from "@/lib/server/tts";
import { languageName } from "@/lib/languages";

export const maxDuration = 120;

interface InterpretBody {
  audioBase64: string;
  direction: "auto" | "me" | "them";
  myLang: string;
  theirLang: string;
  voice: string;
  speed: number;
  engine: "builtin" | "elevenlabs";
  eleven?: { apiKey: string; voiceId: string };
}

export async function POST(req: NextRequest) {
  let body: InterpretBody;
  try {
    body = (await req.json()) as InterpretBody;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
  }

  const {
    audioBase64,
    direction = "auto",
    myLang = "en",
    theirLang = "zh",
    voice = "tongtong",
    speed = 1,
    engine = "builtin",
    eleven,
  } = body || {};

  if (!audioBase64) {
    return NextResponse.json({ ok: false, error: "audioBase64 is required" }, { status: 400 });
  }
  if (myLang === theirLang) {
    return NextResponse.json(
      { ok: false, error: "The two languages must be different" },
      { status: 400 }
    );
  }

  try {
    // 1. Speech to text
    const transcript = await transcribeAudio(audioBase64);
    if (!transcript) {
      return NextResponse.json({ ok: false, error: "No speech detected in the recording" }, { status: 200 });
    }

    // 2. Decide who is speaking (auto mode) and translate
    let speaker: "me" | "them";
    let sourceLang: string;
    let translated: string;

    if (direction === "auto") {
      // One LLM call: detect the language; if it is the user's own language the
      // user spoke -> translate into the other person's language, otherwise the
      // other person spoke -> translate into the user's language.
      const res = await translateUtteranceAuto(transcript, myLang, theirLang);
      speaker = res.speaker;
      sourceLang = res.source;
      translated = res.translation;
    } else if (direction === "me") {
      const res = await translateUtterance(transcript, theirLang, myLang);
      speaker = "me";
      sourceLang = res.source;
      translated = res.translation;
    } else {
      const res = await translateUtterance(transcript, myLang, theirLang);
      speaker = "them";
      sourceLang = res.source;
      translated = res.translation;
    }

    // 3. When the user speaks, speak the translation back in the user's voice
    let audio: string | null = null;
    let audioMime: string | null = null;
    let voiceUsed: string | null = null;
    let engineUsed: string | null = null;
    let degradedNotice: string | null = null;

    if (speaker === "me" && translated) {
      const result = await speak({
        text: translated,
        voice,
        speed,
        engine,
        eleven,
      });
      audio = result.buffer.toString("base64");
      audioMime = result.mime;
      voiceUsed = result.voiceUsed;
      engineUsed = result.engineUsed;
      degradedNotice = result.degradedFrom || null;
    }

    return NextResponse.json({
      ok: true,
      speaker,
      transcript,
      sourceLang,
      translated,
      targetLang: speaker === "me" ? theirLang : myLang,
      targetLangName: languageName(speaker === "me" ? theirLang : myLang),
      audio,
      audioMime,
      voiceUsed,
      engineUsed,
      degradedNotice,
    });
  } catch (err) {
    console.error("[interpret] failed:", err);
    return NextResponse.json(
      { ok: false, error: (err as Error).message || "Interpretation failed" },
      { status: 500 }
    );
  }
}

async function translateUtteranceAuto(
  text: string,
  myLang: string,
  theirLang: string
): Promise<{ source: string; speaker: "me" | "them"; translation: string }> {
  // Single LLM call implementing the routing decision.
  const system = `You are the translation engine of a real-time two-way interpreter.
The device owner (the user) speaks ${languageName(myLang)}. The other person speaks ${languageName(theirLang)}.
You receive one spoken utterance (already transcribed).
Step 1: detect the language the utterance was actually spoken in (ISO 639-1 code).
Step 2: if that detected language is ${languageName(myLang)}, the USER is speaking: translate the utterance into ${languageName(theirLang)}.
Otherwise, treat it as the OTHER PERSON speaking: translate the utterance into ${languageName(myLang)}.
Translate faithfully, naturally and conversationally, like a live human interpreter. Keep the speaker's tone.
Reply with STRICT JSON only, no markdown fences, in exactly this shape:
{"source":"<detected ISO 639-1 code>","speaker":"<me|them>","translation":"<the translation>"}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await chatComplete(system, `Utterance: """${text.slice(0, 2000)}"""`);
    const cleaned = raw.replace(/^```(?:json)?/gim, "").replace(/```$/gim, "").trim();
    try {
      const parsed = JSON.parse(cleaned) as { source?: string; speaker?: string; translation?: string };
      if (parsed.translation && parsed.translation.trim()) {
        const speaker: "me" | "them" =
          parsed.speaker === "me" || parsed.speaker === "them"
            ? (parsed.speaker as "me" | "them")
            : (parsed.source || "").toLowerCase().startsWith(myLang.toLowerCase())
              ? "me"
              : "them";
        return { source: parsed.source || "und", speaker, translation: parsed.translation.trim() };
      }
    } catch {
      /* retry */
    }
  }
  // Fallback: separate detect + translate calls
  const probe = await translateUtterance(text, myLang); // cheap way to get the detected source
  const speaker = (probe.source || "").toLowerCase().startsWith(myLang.toLowerCase()) ? "me" : "them";
  const target = speaker === "me" ? theirLang : myLang;
  const res = await translateUtterance(text, target, probe.source);
  return { source: res.source, speaker, translation: res.translation };
}
