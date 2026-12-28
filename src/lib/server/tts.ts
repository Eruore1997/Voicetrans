/**
 * Speech synthesis layer.
 *
 * Two engines:
 *  - "builtin": the z-ai TTS engine with preset voices. Voices natively
 *    pronounce Chinese and English; the voice-match step picks the preset
 *    closest to the user's own pitch.
 *  - "elevenlabs": optional true voice cloning. The user records a short
 *    sample, we create a cloned voice through the ElevenLabs API (the user
 *    supplies their own API key), and translations are then spoken in a
 *    multilingual clone of the user's actual voice. Nothing is stored
 *    server-side; the key travels with each request and stays in the
 *    user's browser localStorage.
 */

import { synthesizeSpeech } from "./zai";
import { concatWavs, splitForTts } from "./wav";

export interface SpeakOptions {
  text: string;
  voice: string;
  speed: number;
  engine: "builtin" | "elevenlabs";
  eleven?: { apiKey: string; voiceId: string };
}

export interface SpeakResult {
  buffer: Buffer;
  mime: string;
  engineUsed: "builtin" | "elevenlabs";
  voiceUsed: string;
  degradedFrom?: string;
}

async function speakElevenlabs(text: string, opts: SpeakOptions): Promise<Buffer> {
  const eleven = opts.eleven!;
  const chunks = splitForTts(text, 4500);
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
        eleven.voiceId
      )}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: {
          "xi-api-key": eleven.apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: chunk,
          model_id: "eleven_multilingual_v2",
        }),
      }
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`ElevenLabs TTS failed (${res.status}): ${detail.slice(0, 300)}`);
    }
    const ab = await res.arrayBuffer();
    buffers.push(Buffer.from(new Uint8Array(ab)));
  }
  return Buffer.concat(buffers);
}

export async function speak(opts: SpeakOptions): Promise<SpeakResult> {
  if (opts.engine === "elevenlabs" && opts.eleven?.apiKey && opts.eleven?.voiceId) {
    try {
      const buffer = await speakElevenlabs(opts.text, opts);
      return { buffer, mime: "audio/mpeg", engineUsed: "elevenlabs", voiceUsed: "your cloned voice" };
    } catch (err) {
      // Fall back to the built-in engine rather than failing the whole turn
      const { buffer, mime } = await speakBuiltin(opts);
      return {
        buffer,
        mime,
        engineUsed: "builtin",
        voiceUsed: opts.voice,
        degradedFrom: (err as Error).message,
      };
    }
  }
  const { buffer, mime } = await speakBuiltin(opts);
  return { buffer, mime, engineUsed: "builtin", voiceUsed: opts.voice };
}

async function speakBuiltin(opts: SpeakOptions): Promise<{ buffer: Buffer; mime: string }> {
  const chunks = splitForTts(opts.text);
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    const { buffer } = await synthesizeSpeech(chunk, opts.voice, opts.speed);
    buffers.push(buffer);
  }
  return { buffer: concatWavs(buffers), mime: "audio/wav" };
}
