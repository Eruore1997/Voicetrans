import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 120;

/**
 * Optional true voice cloning via ElevenLabs Instant Voice Cloning.
 * The caller supplies their own API key; we only proxy the request and
 * return the created voice id. Nothing is persisted on this server.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      apiKey?: string;
      name?: string;
      sampleBase64?: string;
      mime?: string;
    };
    if (!body?.apiKey || !body?.sampleBase64) {
      return NextResponse.json(
        { ok: false, error: "apiKey and sampleBase64 are required" },
        { status: 400 }
      );
    }

    const mime = body.mime || "audio/wav";
    const ext = mime.includes("mpeg") ? "mp3" : mime.includes("ogg") ? "ogg" : mime.includes("m4a") ? "m4a" : "wav";
    const bytes = Buffer.from(body.sampleBase64, "base64");
    if (bytes.length < 1000) {
      return NextResponse.json({ ok: false, error: "Sample audio is too short" }, { status: 400 });
    }

    const form = new FormData();
    form.append("name", (body.name || "VoiceTrans Voice").slice(0, 80));
    form.append("files", new Blob([new Uint8Array(bytes)], { type: mime }), `sample.${ext}`);

    const res = await fetch("https://api.elevenlabs.io/v1/voices/add", {
      method: "POST",
      headers: { "xi-api-key": body.apiKey },
      body: form,
    });
    const data = (await res.json().catch(() => ({}))) as { voice_id?: string; detail?: { message?: string } };
    if (!res.ok || !data.voice_id) {
      const message = data.detail?.message || `ElevenLabs cloning failed (${res.status})`;
      return NextResponse.json({ ok: false, error: message }, { status: 502 });
    }
    return NextResponse.json({ ok: true, voiceId: data.voice_id });
  } catch (err) {
    console.error("[voice/clone] failed:", err);
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
