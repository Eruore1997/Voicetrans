"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MicRecorder } from "@/lib/audio/recorder";
import { chunksToBase64Wav, base64ToBlob } from "@/lib/audio/wav";
import { languageShort } from "@/lib/languages";
import { getVoice } from "@/lib/voices";
import Transcript from "./Transcript";
import SettingsPanel from "./SettingsPanel";
import VoiceSetup from "./VoiceSetup";
import { DEFAULT_SETTINGS, type Message, type Settings, type Side, type VoiceProfile, type InterpretResponse } from "./types";

const LS_SETTINGS = "vt.settings.v1";
const LS_TRANSCRIPT = "vt.transcript.v1";
const LS_PROFILE = "vt.profile.v1";

/* VAD tuning (chunks are ~43 ms at 48 kHz) */
const PRE_MS = 600;
const ONSET_MS = 210;
const AUTO_HANG_MS = 1000;
const MANUAL_HANG_MS = 1500;
const MIN_UTTER_MS = 450;
const MAX_UTTER_MS = 22000;
const INTERIM_EVERY_MS = 3000;

interface VadState {
  floor: number;
  speech: boolean;
  side: "auto" | Side;
  consec: number;
  lastVoiceAt: number;
  utter: Float32Array[];
  utterSamples: number;
  pre: Float32Array[];
  preLen: number;
  lastInterimAt: number;
}

function freshVad(): VadState {
  return {
    floor: 0.006,
    speech: false,
    side: "auto",
    consec: 0,
    lastVoiceAt: 0,
    utter: [],
    utterSamples: 0,
    pre: [],
    preLen: 0,
    lastInterimAt: 0,
  };
}

function resetVad(v: VadState) {
  v.speech = false;
  v.side = "auto";
  v.consec = 0;
  v.utter = [];
  v.utterSamples = 0;
  v.pre = [];
  v.preLen = 0;
  v.lastInterimAt = 0;
}

async function postJSON<T>(url: string, body: unknown, timeoutMs: number): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const data = (await res.json()) as T;
    return data;
  } finally {
    clearTimeout(timer);
  }
}

const BAR_FACTORS = [0.35, 0.6, 0.85, 1, 0.9, 1, 0.8, 0.55, 0.35];

export default function VoiceTransApp() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [profile, setProfile] = useState<VoiceProfile | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [running, setRunning] = useState(false);
  const [recSide, setRecSide] = useState<Side | null>(null);
  const [status, setStatus] = useState("Idle");
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [interimText, setInterimText] = useState<string | null>(null);
  const [interimSide, setInterimSide] = useState<Side | null>(null);
  const [servicesNote, setServicesNote] = useState<string | null>(null);

  const recorderRef = useRef<MicRecorder | null>(null);
  const runningRef = useRef(false);
  const vadRef = useRef<VadState>(freshVad());
  const settingsRef = useRef(settings);
  const finalChainRef = useRef<Promise<void>>(Promise.resolve());
  const audioQueueRef = useRef<string[]>([]);
  const audioUrlsRef = useRef<Map<string, string>>(new Map());
  const pendingAudioRef = useRef<Map<string, { audioBase64: string; direction: "auto" | Side }>>(new Map());
  const playingRef = useRef(false);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const interimSeqRef = useRef(0);
  const handleChunkRef = useRef<(c: Float32Array) => void>(() => {});

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  /* ---------- persistence ---------- */

  useEffect(() => {
    try {
      const s = localStorage.getItem(LS_SETTINGS);
      if (s) setSettings({ ...DEFAULT_SETTINGS, ...(JSON.parse(s) as Partial<Settings>) });
      const p = localStorage.getItem(LS_PROFILE);
      if (p) setProfile(JSON.parse(p) as VoiceProfile);
      const t = localStorage.getItem(LS_TRANSCRIPT);
      if (t) setMessages(JSON.parse(t) as Message[]);
    } catch {
      /* corrupted storage: start fresh */
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LS_SETTINGS, JSON.stringify(settings));
    } catch { /* ignore */ }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_TRANSCRIPT, JSON.stringify(messages.slice(-80)));
    } catch { /* ignore */ }
  }, [messages]);

  /* ---------- audio playback queue ---------- */

  const playNextRef = useRef<() => void>(() => {});

  const playNext = useCallback(() => {
    if (playingRef.current) return;
    const next = audioQueueRef.current.shift();
    if (!next) {
      setStatus(runningRef.current ? (settingsRef.current.mode === "auto" ? "Listening..." : "Ready") : "Idle");
      return;
    }
    const url = audioUrlsRef.current.get(next);
    if (!url) {
      playNext();
      return;
    }
    playingRef.current = true;
    const audio = new Audio(url);
    audioElRef.current = audio;
    const done = () => {
      playingRef.current = false;
      playNext();
    };
    audio.onended = done;
    audio.onerror = done;
    audio.play().catch(done);
  }, []);

  useEffect(() => {
    playNextRef.current = playNext;
  }, [playNext]);

  const enqueueAudio = useCallback((msgId: string, b64: string, mime: string) => {
    try {
      const url = URL.createObjectURL(base64ToBlob(b64, mime));
      const prev = audioUrlsRef.current.get(msgId);
      if (prev) URL.revokeObjectURL(prev);
      audioUrlsRef.current.set(msgId, url);
      audioQueueRef.current.push(msgId);
      playNextRef.current();
    } catch {
      /* audio decode failure: continue silently */
    }
  }, []);

  /* ---------- server calls ---------- */

  const sendInterim = useCallback((chunks: Float32Array[], sr: number) => {
    const seq = ++interimSeqRef.current;
    const audioBase64 = chunksToBase64Wav(chunks, sr);
    postJSON<{ ok: boolean; text?: string }>("/api/transcribe", { audioBase64 }, 30000)
      .then((res) => {
        if (seq === interimSeqRef.current && res.ok && res.text && res.text.trim()) {
          setInterimText(res.text.trim());
        }
      })
      .catch(() => {
        /* interim caption failure is non-fatal */
      });
  }, []);

  const enqueueFinal = useCallback(
    (audioBase64: string, direction: "auto" | Side) => {
      const s = settingsRef.current;
      const tempId = `m${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      pendingAudioRef.current.set(tempId, { audioBase64, direction });
      const label =
        direction === "auto"
          ? "Detecting who is speaking..."
          : direction === "me"
            ? "Translating what you said..."
            : "Captioning what they said...";
      setMessages((prev) => [
        ...prev,
        {
          id: tempId,
          side: direction === "them" ? "them" : "me",
          translated: "",
          state: "pending",
          pendingLabel: label,
          ts: Date.now(),
        },
      ]);
      setInterimText(null);
      setInterimSide(null);
      setStatus("Translating...");

      finalChainRef.current = finalChainRef.current
        .then(async () => {
          let res: InterpretResponse;
          try {
            res = await postJSON<InterpretResponse>(
              "/api/interpret",
              {
                audioBase64,
                direction,
                myLang: s.myLang,
                theirLang: s.theirLang,
                voice: s.voice,
                speed: s.speed,
                engine: s.engine,
                eleven:
                  s.engine === "elevenlabs" && s.elevenKey && s.elevenVoiceId
                    ? { apiKey: s.elevenKey, voiceId: s.elevenVoiceId }
                    : undefined,
              },
              110000
            );
          } catch (e) {
            const msg = (e as Error).message;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempId
                  ? { ...m, state: "error", errorText: msg.includes("not configured") ? "Voice services unavailable on this host." : msg }
                  : m
              )
            );
            if (msg.includes("not configured")) {
              setServicesNote(msg);
            } else {
              setError(msg);
            }
            return;
          }
          if (!res.ok) {
            const errText = res.error || "Processing failed";
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempId
                  ? { ...m, state: "error", errorText: errText.includes("not configured") ? "Voice services unavailable on this host." : errText }
                  : m
              )
            );
            if (errText.includes("not configured")) {
              setServicesNote(errText);
            }
            return;
          }
          pendingAudioRef.current.delete(tempId);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempId
                ? {
                    ...m,
                    side: res.speaker === "me" ? "me" : "them",
                    original: res.transcript,
                    translated: res.translated || "(no translation)",
                    sourceLang: res.sourceLang,
                    targetLang: res.targetLang,
                    state: "final",
                    canReplay: Boolean(res.audio),
                    voiceUsed: res.speaker === "me" ? res.voiceUsed || getVoice(s.voice)?.label : undefined,
                    ts: Date.now(),
                  }
                : m
            )
          );
          if (res.degradedNotice) {
            setError(`Cloned voice unavailable, used built-in voice instead: ${res.degradedNotice}`);
          }
          if (res.audio && res.speaker === "me") {
            enqueueAudio(tempId, res.audio, res.audioMime || "audio/wav");
            setStatus("Speaking in your voice...");
          } else {
            setStatus(runningRef.current ? (s.mode === "auto" ? "Listening..." : "Ready") : "Idle");
          }
        })
        .catch(() => {
          /* chain continues */
        });
    },
    [enqueueAudio]
  );

  /* ---------- VAD pipeline ---------- */

  const finalizeUtterance = useCallback(() => {
    const v = vadRef.current;
    const sr = recorderRef.current?.sampleRate ?? 48000;
    const chunks = v.utter;
    const samples = v.utterSamples;
    const side = v.side;
    resetVad(v);
    setRecSide(null);
    setInterimText(null);
    setInterimSide(null);
    if (!chunks.length || (samples / sr) * 1000 < MIN_UTTER_MS) {
      setStatus(runningRef.current ? (settingsRef.current.mode === "auto" ? "Listening..." : "Ready") : "Idle");
      return;
    }
    const audioBase64 = chunksToBase64Wav(chunks, sr);
    const direction = side === "auto" ? "auto" : side;
    enqueueFinal(audioBase64, direction);
  }, [enqueueFinal]);

  const handleChunk = useCallback(
    (chunk: Float32Array) => {
      const v = vadRef.current;
      const s = settingsRef.current;
      if (!runningRef.current) return;
      const now = performance.now();
      const sr = recorderRef.current?.sampleRate ?? 48000;
      const chunkMs = (chunk.length / sr) * 1000;

      let rms = 0;
      for (let i = 0; i < chunk.length; i++) rms += chunk[i] * chunk[i];
      rms = Math.sqrt(rms / chunk.length);
      setLevel(Math.min(1, rms * 7));

      const threshold = Math.max(0.011, v.floor * 3);
      const voiced = rms > threshold;
      const hang = s.mode === "auto" ? AUTO_HANG_MS : MANUAL_HANG_MS;

      if (!v.speech) {
        v.floor = v.floor * 0.985 + rms * 0.015;
        const preMs = (PRE_MS / 1000) * sr;
        v.pre.push(chunk);
        v.preLen += chunk.length;
        while (v.preLen > preMs && v.pre.length > 1) {
          v.preLen -= v.pre[0].length;
          v.pre.shift();
        }
        if (voiced) {
          v.consec += 1;
          if (v.consec * chunkMs >= ONSET_MS && s.mode === "auto") {
            v.utter = [...v.pre];
            v.utterSamples = v.preLen;
            v.pre = [];
            v.preLen = 0;
            v.speech = true;
            v.side = "auto";
            v.lastVoiceAt = now;
            v.lastInterimAt = now;
            v.consec = 0;
            setStatus("Capturing speech...");
          }
        } else {
          v.consec = 0;
        }
        return;
      }

      // inside an utterance
      v.utter.push(chunk);
      v.utterSamples += chunk.length;
      if (voiced) v.lastVoiceAt = now;

      const durMs = (v.utterSamples / sr) * 1000;
      if (now - v.lastInterimAt >= INTERIM_EVERY_MS && durMs > 1600) {
        v.lastInterimAt = now;
        sendInterim([...v.utter], sr);
        if (v.side === "auto") setInterimSide(null);
        else setInterimSide(v.side);
      }

      if (now - v.lastVoiceAt > hang || durMs > MAX_UTTER_MS) {
        finalizeUtterance();
      }
    },
    [finalizeUtterance, sendInterim]
  );

  useEffect(() => {
    handleChunkRef.current = handleChunk;
  }, [handleChunk]);

  useEffect(() => {
    return () => {
      runningRef.current = false;
      const rec = recorderRef.current;
      recorderRef.current = null;
      void rec?.stop();
    };
  }, []);

  /* ---------- session control ---------- */

  const startSession = useCallback(async () => {
    setError(null);
    const s = settingsRef.current;
    if (s.engine === "elevenlabs" && (!s.elevenKey || !s.elevenVoiceId)) {
      setError("Cloned voice engine is selected but no API key or voice ID is set. Add them in Settings, or switch back to the built-in voice.");
      return;
    }
    try {
      const rec = new MicRecorder();
      rec.onChunk = (c) => handleChunkRef.current(c);
      await rec.start();
      vadRef.current = freshVad();
      recorderRef.current = rec;
      runningRef.current = true;
      setRunning(true);
      setInterimText(null);
      setInterimSide(null);
      setStatus(s.mode === "auto" ? "Listening... just talk naturally" : "Ready — pick who is talking");
    } catch (e) {
      setError(
        "Could not access the microphone: " +
          (e as Error).message +
          ". Grant mic permission in the browser and make sure the page is served over https."
      );
    }
  }, []);

  const stopSession = useCallback(async () => {
    runningRef.current = false;
    setRunning(false);
    setRecSide(null);
    setInterimText(null);
    setInterimSide(null);
    // flush any in-progress utterance so nothing is lost
    if (vadRef.current.speech && vadRef.current.utterSamples > 0) {
      const v = vadRef.current;
      const sr = recorderRef.current?.sampleRate ?? 48000;
      const chunks = v.utter;
      const samples = v.utterSamples;
      const side = v.side;
      resetVad(v);
      if (chunks.length && (samples / sr) * 1000 >= MIN_UTTER_MS) {
        enqueueFinal(chunksToBase64Wav(chunks, sr), side === "auto" ? "auto" : side);
      }
    }
    setStatus("Idle");
    const rec = recorderRef.current;
    recorderRef.current = null;
    await rec?.stop();
    setLevel(0);
  }, [enqueueFinal]);

  const beginManual = useCallback(
    (side: Side) => {
      if (!runningRef.current) {
        void startSession().then(() => {
          const v = vadRef.current;
          if (!v.speech) {
            v.side = side;
            v.speech = true;
            v.utter = [];
            v.utterSamples = 0;
            v.pre = [];
            v.preLen = 0;
            v.lastVoiceAt = performance.now();
            v.lastInterimAt = v.lastVoiceAt;
            setRecSide(side);
            setStatus(side === "me" ? "Recording (you) — pause or tap to send" : "Recording (them) — pause or tap to send");
          }
        });
        return;
      }
      const v = vadRef.current;
      if (v.speech) return;
      v.side = side;
      v.speech = true;
      v.utter = [];
      v.utterSamples = 0;
      v.pre = [];
      v.preLen = 0;
      v.lastVoiceAt = performance.now();
      v.lastInterimAt = v.lastVoiceAt;
      setRecSide(side);
      setStatus(side === "me" ? "Recording (you) — pause or tap to send" : "Recording (them) — pause or tap to send");
    },
    [startSession]
  );

  const toggleManual = useCallback(
    (side: Side) => {
      const v = vadRef.current;
      if (v.speech && v.side === side) {
        finalizeUtterance();
      } else if (!v.speech) {
        beginManual(side);
      }
    },
    [beginManual, finalizeUtterance]
  );

  const onModeChange = useCallback((mode: Settings["mode"]) => {
    setSettings((s) => ({ ...s, mode }));
    const v = vadRef.current;
    if (v.speech && v.side === "auto" && mode === "manual") {
      // let the current auto utterance finish naturally
    }
    setStatus(
      runningRef.current
        ? mode === "auto"
          ? "Listening... just talk naturally"
          : "Ready — pick who is talking"
        : "Idle"
    );
  }, []);

  /* ---------- transcript actions ---------- */

  const onReplay = useCallback((id: string) => {
    const url = audioUrlsRef.current.get(id);
    if (!url) return;
    const audio = new Audio(url);
    audioElRef.current = audio;
    void audio.play();
  }, []);

  const onRetry = useCallback(
    (id: string) => {
      const pending = pendingAudioRef.current.get(id);
      if (!pending) {
        setError("The original audio for this message is no longer available. Please speak again.");
        return;
      }
      pendingAudioRef.current.delete(id);
      setMessages((prev) => prev.filter((m) => m.id !== id));
      enqueueFinal(pending.audioBase64, pending.direction);
    },
    [enqueueFinal]
  );

  /* ---------- render ---------- */

  const s = settings;
  const myVoiceLabel = getVoice(s.voice)?.label ?? s.voice;
  const pairMe = `${languageShort(s.myLang)} → ${languageShort(s.theirLang)}`;
  const pairThem = `${languageShort(s.theirLang)} → ${languageShort(s.myLang)}`;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <div className="brand-mark">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round">
              <rect x="9" y="2.5" width="6" height="11" rx="3" />
              <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
              <path d="M12 17.5V21" />
            </svg>
          </div>
          <div>
            <h1>VoiceTrans</h1>
            <span className="brand-sub">Real-time interpreter · voice-preserving</span>
          </div>
        </div>
        <div className="header-right">
          <div className="pair-chip" title="What the other side hears">
            <span>You: {pairMe}</span>
          </div>
          <div className="pair-chip" title="What you read">
            <span>They: {pairThem}</span>
          </div>
          <button className="icon-btn" onClick={() => setSetupOpen(true)} title="Match your voice">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z" />
            </svg>
            {profile ? `Voice: ${getVoice(profile.voice)?.label ?? profile.voice}` : "Match my voice"}
          </button>
          <button className="icon-btn" onClick={() => setSettingsOpen(true)} title="Settings">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
              <path d="M19.4 13a7.8 7.8 0 0 0 0-2l2-1.6a.5.5 0 0 0 .1-.6l-1.9-3.3a.5.5 0 0 0-.6-.2l-2.4 1a7.7 7.7 0 0 0-1.7-1l-.4-2.5a.5.5 0 0 0-.5-.4h-3.8a.5.5 0 0 0-.5.4l-.4 2.5a7.7 7.7 0 0 0-1.7 1l-2.4-1a.5.5 0 0 0-.6.2L2.7 8.8a.5.5 0 0 0 .1.6L4.8 11a7.8 7.8 0 0 0 0 2l-2 1.6a.5.5 0 0 0-.1.6l1.9 3.3c.1.2.4.3.6.2l2.4-1a7.7 7.7 0 0 0 1.7 1l.4 2.5c0 .2.2.4.5.4h3.8c.2 0 .4-.2.5-.4l.4-2.5a7.7 7.7 0 0 0 1.7-1l2.4 1c.2.1.5 0 .6-.2l1.9-3.3a.5.5 0 0 0-.1-.6L19.4 13ZM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7Z" />
            </svg>
            Settings
          </button>
        </div>
      </header>

      {!profile && !setupOpen ? (
        <div className="setup-banner">
          <span>
            Voice match not run yet — translations will use the default preset ({myVoiceLabel}).
          </span>
          <button onClick={() => setSetupOpen(true)}>Match my voice now</button>
        </div>
      ) : null}

      {servicesNote ? (
        <div className="setup-banner services-banner">
          <span>{servicesNote}</span>
          <button onClick={() => setServicesNote(null)}>Dismiss</button>
        </div>
      ) : null}

      <main className="chat-area">
        <Transcript
          messages={messages}
          myLang={s.myLang}
          theirLang={s.theirLang}
          interimText={interimText}
          interimSide={interimSide}
          onReplay={onReplay}
          onRetry={onRetry}
        />
      </main>

      <footer className="dock">
        <div className="dock-top">
          <div className="segmented">
            <button className={`seg ${s.mode === "auto" ? "active" : ""}`} onClick={() => onModeChange("auto")}>
              Auto
            </button>
            <button className={`seg ${s.mode === "manual" ? "active" : ""}`} onClick={() => onModeChange("manual")}>
              Manual
            </button>
          </div>
          <div className="status-pill">{status}</div>
        </div>

        <div className="dock-main">
          {s.mode === "auto" ? (
            <>
              <button
                className={`mic-btn ${running ? "on" : ""} ${running ? "stop-state" : ""}`}
                onClick={() => (running ? void stopSession() : void startSession())}
                aria-label={running ? "Stop conversation" : "Start conversation"}
              >
                <span className="ring" />
                <span className="ring" />
                <span className="ring" />
                {running ? (
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                ) : (
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z" />
                  </svg>
                )}
              </button>
              <div className={`level-bars ${level < 0.02 ? "quiet" : ""}`}>
                {BAR_FACTORS.map((f, i) => (
                  <span key={i} style={{ transform: `scaleY(${Math.max(0.12, Math.min(1, level * f * 1.6))})` }} />
                ))}
              </div>
            </>
          ) : (
            <div className="manual-btns">
              <button
                className={`side-btn me ${recSide === "me" ? "recording" : ""}`}
                onClick={() => toggleManual("me")}
              >
                {recSide === "me" ? "Send now (you)" : `You speak (${languageShort(s.myLang)})`}
              </button>
              <button
                className={`side-btn them ${recSide === "them" ? "recording" : ""}`}
                onClick={() => toggleManual("them")}
              >
                {recSide === "them" ? "Send now (them)" : `They speak (${languageShort(s.theirLang)})`}
              </button>
            </div>
          )}
        </div>

        <p className="dock-hint">
          {s.mode === "auto"
            ? running
              ? `Talk in ${languageShort(s.myLang)} or ${languageShort(s.theirLang)} — VoiceTrans detects the language, translates, and speaks your words in the other language in your voice. Their speech appears here as live captions.`
              : "Tap the microphone to start a hands-free interpreted conversation."
            : running
              ? "Tap the side that is about to talk. Recording stops automatically after a short pause, or tap again to send immediately."
              : "Tap the microphone once, then use the two buttons to record either side of the conversation."}
        </p>
      </footer>

      {error ? (
        <div className="toast">
          <span>{error}</span>
          <button onClick={() => setError(null)}>×</button>
        </div>
      ) : null}

      {settingsOpen ? (
        <SettingsPanel
          settings={s}
          onApply={(next) => setSettings(next)}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}

      {setupOpen ? (
        <VoiceSetup
          settings={s}
          onApply={(next: Settings, prof: VoiceProfile) => {
            setSettings(next);
            if (prof && prof.voice) setProfile(prof);
            try {
              localStorage.setItem(LS_PROFILE, JSON.stringify(prof));
            } catch { /* ignore */ }
          }}
          onClose={() => setSetupOpen(false)}
        />
      ) : null}
    </div>
  );
}
