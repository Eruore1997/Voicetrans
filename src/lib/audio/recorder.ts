"use client";

/**
 * Microphone recorder built on AudioWorklet.
 * Streams fixed-size Float32 chunks to the main thread for VAD + buffering.
 */

const WORKLET_SRC = `
class VTCollector extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Float32Array(2048);
    this._n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    let i = 0;
    while (i < ch.length) {
      const take = Math.min(ch.length - i, 2048 - this._n);
      this._buf.set(ch.subarray(i, i + take), this._n);
      this._n += take;
      i += take;
      if (this._n === 2048) {
        const copy = new Float32Array(2048);
        copy.set(this._buf);
        this.port.postMessage({ type: "chunk", data: copy });
        this._n = 0;
      }
    }
    return true;
  }
}
registerProcessor("vt-collector", VTCollector);
`;

export class MicRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private onChunkHandler: ((chunk: Float32Array) => void) | null = null;

  /** Called for every ~2048-sample chunk at the AudioContext sample rate. */
  set onChunk(handler: ((chunk: Float32Array) => void) | null) {
    this.onChunkHandler = handler;
  }

  get sampleRate(): number {
    return this.ctx ? this.ctx.sampleRate : 48000;
  }

  get active(): boolean {
    return this.ctx !== null;
  }

  async start(): Promise<void> {
    if (this.ctx) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.stream = stream;
    const Ctor: typeof AudioContext =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctor();
    this.ctx = ctx;

    const blob = new Blob([WORKLET_SRC], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }

    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "vt-collector");
    node.port.onmessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; data?: Float32Array };
      if (d && d.type === "chunk" && d.data && this.onChunkHandler) {
        this.onChunkHandler(d.data);
      }
    };
    this.node = node;
    // Silent sink so the graph runs without feedback noise
    const sink = ctx.createGain();
    sink.gain.value = 0;
    this.sink = sink;
    src.connect(node);
    node.connect(sink);
    sink.connect(ctx.destination);
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
  }

  async stop(): Promise<void> {
    this.onChunkHandler = null;
    try {
      this.node?.disconnect();
      this.sink?.disconnect();
    } catch {
      /* already disconnected */
    }
    this.node = null;
    this.sink = null;
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.ctx) {
      try {
        await this.ctx.close();
      } catch {
        /* closing twice */
      }
      this.ctx = null;
    }
  }
}

/** Concatenate Float32 chunks into one continuous array. */
export function concatChunks(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Float32Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
