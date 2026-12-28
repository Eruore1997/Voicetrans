import { NextRequest, NextResponse } from "next/server";
import { transcribeAudio } from "@/lib/server/zai";

export const maxDuration = 60;

/** Lightweight endpoint used for live interim captions while someone is still talking. */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { audioBase64?: string };
    if (!body?.audioBase64) {
      return NextResponse.json({ ok: false, error: "audioBase64 is required" }, { status: 400 });
    }
    const text = await transcribeAudio(body.audioBase64);
    return NextResponse.json({ ok: true, text });
  } catch (err) {
    console.error("[transcribe] failed:", err);
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
