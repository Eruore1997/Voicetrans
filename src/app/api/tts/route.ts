import { NextRequest, NextResponse } from "next/server";
import { speak } from "@/lib/server/tts";
import { VOICE_IDS } from "@/lib/voices";

export const maxDuration = 120;

/**
 * Voice preview endpoint: generates a short spoken sample so the user can
 * pick the voice that best matches their own before a conversation.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      text?: string;
      voice?: string;
      speed?: number;
      engine?: "builtin" | "elevenlabs";
      eleven?: { apiKey: string; voiceId: string };
    };
    const text = (body.text || "").trim().slice(0, 1024);
    if (!text) {
      return NextResponse.json({ ok: false, error: "text is required" }, { status: 400 });
    }
    const engine = body.engine === "elevenlabs" ? "elevenlabs" : "builtin";
    const voice = VOICE_IDS.includes(body.voice || "") ? body.voice! : "tongtong";
    const speed = Math.min(2, Math.max(0.5, body.speed || 1));

    const result = await speak({
      text,
      voice,
      speed,
      engine,
      eleven: body.eleven,
    });

    return new NextResponse(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        "Content-Type": result.mime,
        "X-Voice-Used": result.voiceUsed,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[tts] failed:", err);
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
