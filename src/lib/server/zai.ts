/**
 * Server-side access to the z-ai services (ASR / TTS / LLM).
 *
 * Primary path is the z-ai-web-dev-sdk. If the SDK call fails (for example in
 * an environment where only the z-ai CLI is available), we fall back to the
 * CLI so the app keeps working. Everything here is backend-only.
 */

import { tmpdir } from "os";
import { join } from "path";
import { writeFile, readFile, rm } from "fs/promises";
import { randomUUID } from "crypto";

type AnySDK = {
  audio: {
    asr: { create: (args: { file_base64: string }) => Promise<{ text?: string }> };
    tts: {
      create: (args: {
        input: string;
        voice: string;
        speed: number;
        response_format: string;
        stream: boolean;
      }) => Promise<{ arrayBuffer: () => Promise<ArrayBuffer> }>;
    };
  };
  chat: {
    completions: {
      create: (args: {
        messages: { role: string; content: string }[];
        thinking?: { type: string };
      }) => Promise<{ choices?: { message?: { content?: string } }[] }>;
    };
  };
};

let sdkPromise: Promise<AnySDK> | null = null;

async function getSDK(): Promise<AnySDK> {
  if (!sdkPromise) {
    sdkPromise = (async () => {
      const mod = await import("z-ai-web-dev-sdk");
      const ZAI = (mod as unknown as { default?: { create: () => Promise<AnySDK> } }).default;
      if (!ZAI || typeof ZAI.create !== "function") {
        throw new Error("z-ai-web-dev-sdk default export missing create()");
      }
      return ZAI.create();
    })();
    sdkPromise.catch(() => {
      // allow a later retry after a transient failure
      sdkPromise = null;
    });
  }
  return sdkPromise;
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    ),
  ]);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function isRateLimit(err: unknown): boolean {
  const msg = String((err as Error)?.message || err);
  return msg.includes("429") || msg.toLowerCase().includes("too many requests");
}

/** The host has no z-ai credentials: every voice/LLM call fails the same way. */
export function isMissingConfig(err: unknown): boolean {
  const msg = String((err as Error)?.message || err);
  return msg.includes("Configuration file not found");
}

export function missingConfigMessage(): string {
  return (
    "Voice services are not configured on this host. VoiceTrans needs a .z-ai-config file " +
    "(JSON containing baseUrl and apiKey for the z-ai services) in the app directory, the home " +
    "directory, or /etc. See the README section \"Voice service credentials\" for details."
  );
}

/** Retry a call on rate-limit errors with growing pauses (TTS/ASR quotas are tight). */
async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (isRateLimit(err) && attempt < tries - 1) {
        await sleep(2500 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function run(cmd: string, args: string[], timeoutMs = 90000): Promise<string> {
  const { execFile } = require("child_process") as typeof import("child_process");
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`${cmd} failed: ${String(stderr || err.message).slice(0, 400)}`));
      } else {
        resolve(String(stdout));
      }
    });
  });
}

/* ------------------------------- ASR ------------------------------- */

export async function transcribeAudio(audioBase64: string): Promise<string> {
  if (!audioBase64 || audioBase64.length < 64) {
    throw new Error("Audio payload is empty or too short");
  }
  try {
    const zai = await getSDK();
    const res = await withRetry(() =>
      withTimeout(zai.audio.asr.create({ file_base64: audioBase64 }), 60000, "ASR")
    );
    const text = (res?.text || "").trim();
    if (text) return text;
    throw new Error("ASR returned empty text");
  } catch (sdkErr) {
    if (isMissingConfig(sdkErr)) throw new Error(missingConfigMessage());
    // CLI fallback
    try {
      const id = randomUUID();
      const wavPath = join(tmpdir(), `vt-asr-${id}.wav`);
      const outPath = join(tmpdir(), `vt-asr-${id}.json`);
      await writeFile(wavPath, Buffer.from(audioBase64, "base64"));
      await run("z-ai", ["asr", "-f", wavPath, "-o", outPath]);
      const raw = await readFile(outPath, "utf8");
      await rm(wavPath, { force: true });
      await rm(outPath, { force: true });
      let text = "";
      try {
        const parsed = JSON.parse(raw);
        text = String(parsed.text ?? parsed.result ?? parsed.transcription ?? "").trim();
      } catch {
        text = raw.trim();
      }
      if (text) return text;
      throw new Error("CLI ASR returned empty text");
    } catch (cliErr) {
      throw new Error(
        `Speech recognition failed (sdk: ${(sdkErr as Error).message}; cli: ${(cliErr as Error).message})`
      );
    }
  }
}

/* ------------------------------- TTS ------------------------------- */

export interface TtsResult {
  buffer: Buffer;
  mime: string;
}

export async function synthesizeSpeech(
  text: string,
  voice: string,
  speed: number
): Promise<TtsResult> {
  const clean = text.trim();
  if (!clean) throw new Error("TTS input text is empty");
  const safeSpeed = Math.min(2, Math.max(0.5, speed || 1));
  try {
    const zai = await getSDK();
    const res = await withRetry(() =>
      withTimeout(
        zai.audio.tts.create({
          input: clean.slice(0, 1024),
          voice,
          speed: safeSpeed,
          response_format: "wav",
          stream: false,
        }),
        90000,
        "TTS"
      )
    );
    const buffer = Buffer.from(new Uint8Array(await res.arrayBuffer()));
    if (!buffer || buffer.length < 1000) throw new Error("TTS returned empty audio");
    return { buffer, mime: "audio/wav" };
  } catch (sdkErr) {
    if (isMissingConfig(sdkErr)) throw new Error(missingConfigMessage());
    try {
      const id = randomUUID();
      const outPath = join(tmpdir(), `vt-tts-${id}.wav`);
      await run("z-ai", [
        "tts", "-i", clean.slice(0, 1024), "-o", outPath,
        "-v", voice, "-s", String(safeSpeed), "-f", "wav",
      ]);
      const buffer = await readFile(outPath);
      await rm(outPath, { force: true });
      if (!buffer || buffer.length < 1000) throw new Error("CLI TTS returned empty audio");
      return { buffer, mime: "audio/wav" };
    } catch (cliErr) {
      throw new Error(
        `Speech synthesis failed (sdk: ${(sdkErr as Error).message}; cli: ${(cliErr as Error).message})`
      );
    }
  }
}

/* ------------------------------- LLM ------------------------------- */

export async function chatComplete(system: string, user: string): Promise<string> {
  try {
    const zai = await getSDK();
    const completion = await withRetry(() =>
      withTimeout(
        zai.chat.completions.create({
          messages: [
            { role: "assistant", content: system },
            { role: "user", content: user },
          ],
          thinking: { type: "disabled" },
        }),
        60000,
        "LLM"
      )
    );
    const content = completion?.choices?.[0]?.message?.content;
    if (!content || !content.trim()) throw new Error("LLM returned empty content");
    return content.trim();
  } catch (sdkErr) {
    if (isMissingConfig(sdkErr)) throw new Error(missingConfigMessage());
    try {
      const id = randomUUID();
      const outPath = join(tmpdir(), `vt-chat-${id}.json`);
      await run("z-ai", ["chat", "-p", user, "-s", system, "-o", outPath]);
      const raw = await readFile(outPath, "utf8");
      await rm(outPath, { force: true });
      let content = raw.trim();
      try {
        const parsed = JSON.parse(raw);
        content = String(parsed.content ?? parsed.response ?? parsed.message?.content ?? raw).trim();
      } catch {
        /* raw text fallback */
      }
      if (content) return content;
      throw new Error("CLI LLM returned empty content");
    } catch (cliErr) {
      throw new Error(
        `Translation failed (sdk: ${(sdkErr as Error).message}; cli: ${(cliErr as Error).message})`
      );
    }
  }
}
