/**
 * WAV utilities for the server: concatenate several WAV buffers of the same
 * sample rate into one, and parse basic chunk structure.
 */

export interface WavInfo {
  sampleRate: number;
  channels: number;
  /** Raw PCM data of the first "data" chunk */
  data: Buffer;
}

export function parseWav(buffer: Buffer): WavInfo {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF") {
    throw new Error("Not a RIFF/WAV buffer");
  }
  // Walk chunks to find fmt + data (robust against extra chunks such as LIST)
  let offset = 12;
  let sampleRate = 24000;
  let channels = 1;
  let data: Buffer | null = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "fmt ") {
      channels = buffer.readUInt16LE(offset + 10);
      sampleRate = buffer.readUInt32LE(offset + 12);
    } else if (id === "data") {
      const end = Math.min(offset + 8 + size, buffer.length);
      data = buffer.subarray(offset + 8, end);
      // keep scanning? data is normally last; break for speed
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (!data) throw new Error("WAV buffer has no data chunk");
  return { sampleRate, channels, data };
}

/** Concatenate WAV buffers assumed to share sample rate and channel count. */
export function concatWavs(buffers: Buffer[]): Buffer {
  if (buffers.length === 0) throw new Error("No WAV buffers to concatenate");
  if (buffers.length === 1) return buffers[0];
  const first = parseWav(buffers[0]);
  const chunks: Buffer[] = [];
  for (const b of buffers) {
    const info = parseWav(b);
    if (info.sampleRate !== first.sampleRate || info.channels !== first.channels) {
      throw new Error("Cannot concatenate WAVs with different formats");
    }
    chunks.push(info.data);
  }
  const dataLength = chunks.reduce((n, c) => n + c.length, 0);
  const out = Buffer.alloc(44 + dataLength);
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + dataLength, 4);
  out.write("WAVE", 8, "ascii");
  out.write("fmt ", 12, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); // PCM
  out.writeUInt16LE(first.channels, 22);
  out.writeUInt32LE(first.sampleRate, 24);
  out.writeUInt32LE(first.sampleRate * first.channels * 2, 28); // byte rate (16-bit)
  out.writeUInt16LE(first.channels * 2, 32); // block align
  out.writeUInt16LE(16, 34); // bits per sample
  out.write("data", 36, "ascii");
  out.writeUInt32LE(dataLength, 40);
  let pos = 44;
  for (const c of chunks) {
    c.copy(out, pos);
    pos += c.length;
  }
  return out;
}

/** Split long text into TTS-sized chunks on sentence boundaries. */
export function splitForTts(text: string, maxLength = 900): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLength) return [clean];
  const sentences = clean.match(/[^.!?。！？…]+[.!?。！？…]*/g) || [clean];
  const chunks: string[] = [];
  let current = "";
  for (const s of sentences) {
    if ((current + s).length <= maxLength) {
      current += s;
    } else {
      if (current.trim()) chunks.push(current.trim());
      if (s.length <= maxLength) {
        current = s;
      } else {
        // very long single sentence: hard split on spaces/characters
        let rest = s;
        while (rest.length > maxLength) {
          let cut = rest.lastIndexOf(" ", maxLength);
          if (cut < maxLength * 0.5) cut = maxLength;
          chunks.push(rest.slice(0, cut).trim());
          rest = rest.slice(cut);
        }
        current = rest;
      }
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}
