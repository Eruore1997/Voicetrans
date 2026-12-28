"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MicRecorder } from "@/lib/audio/recorder";
import { chunksToBase64Wav, base64ToBlob } from "@/lib/audio/wav";
import { estimateF0, describePitch } from "@/lib/audio/pitch";
import { VOICES, recommendVoice, previewPhraseFor, samplePhraseFor, getVoice } from "@/lib/voices";
import { languageName } from "@/lib/languages";
import type { Engine, Settings, VoiceProfile } from "./types";

interface Props {
  settings: Settings;
  onApply: (s: Settings, profile: VoiceProfile) => void;
  onClose: () => void;
}

const SAMPLE_SECONDS = 10;

export default function VoiceSetup({ settings, onApply, onClose }: Props) {
  const [phase, setPhase] = useState<"idle" | "recording" | "analyzing" | "done" | "error">("idle");
  const [countdown, setCountdown] = useState(0);
  const [profile, setProfile] = useState<VoiceProfile | null>(null);
  const [pitchText, setPitchText] = useState<string>("");
  const [errMsg, setErrMsg] = useState<string>("");
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [cloneState, setCloneState] = useState<"idle" | "working" | "done" | "error">("idle");
  const [cloneMsg, setCloneMsg] = useState<string>("");

  const recorderRef = useRef<MicRecorder | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const countdownRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cleanupRecorder = useCallback(async () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (countdownRef.current) {
      clearTimeout(countdownRef.current);
      countdownRef.current = null;
    }
    const rec = recorderRef.current;
    recorderRef.current = null;
    await rec?.stop();
  }, []);

  useEffect(() => {
    return () => {
      void cleanupRecorder();
      if (audioRef.current) audioRef.current.pause();
    };
  }, [cleanupRecorder]);

  const startRecording = async () => {
    setErrMsg("");
    setProfile(null);
    setPitchText("");
    chunksRef.current = [];
    try {
      const rec = new MicRecorder();
      rec.onChunk = (chunk) => {
        if (recorderRef.current === rec) chunksRef.current.push(chunk);
      };
      await rec.start();
      recorderRef.current = rec;
      setPhase("recording");
      let left = SAMPLE_SECONDS;
      setCountdown(left);
      timerRef.current = setInterval(() => {
        left -= 1;
        setCountdown(Math.max(0, left));
      }, 1000);
      countdownRef.current = setTimeout(() => stopRecording(), SAMPLE_SECONDS * 1000);
    } catch (e) {
      setPhase("error");
      setErrMsg("Microphone access failed: " + (e as Error).message);
    }
  };

  const stopRecording = async () => {
    if (phase !== "recording") return;
    setPhase("analyzing");
    const rec = recorderRef.current;
    const sr = rec?.sampleRate ?? 48000;
    await cleanupRecorder();
    const chunks = chunksRef.current;
    const totalSamples = chunks.reduce((n, c) => n + c.length, 0);
    const seconds = totalSamples / sr;
    try {
      const f0 = estimateF0(
        (() => {
          const total = chunks.reduce((n, c) => n + c.length, 0);
          const out = new Float32Array(total);
          let pos = 0;
          for (const c of chunks) {
            out.set(c, pos);
            pos += c.length;
          }
          return out;
        })(),
        sr
      );
      if (!f0) {
        setPhase("error");
        setErrMsg(
          `Could not detect your voice pitch — the recording was ${seconds.toFixed(1)}s. Speak the full phrase clearly in a quiet room and try again.`
        );
        return;
      }
      const rec2 = recommendVoice(f0, settings.theirLang);
      setPitchText(describePitch(f0));
      setProfile({ f0, voice: rec2.voice, reason: rec2.reason });
      setPhase("done");
    } catch (e) {
      setPhase("error");
      setErrMsg((e as Error).message);
    }
  };

  const playPreview = async (voiceId: string) => {
    if (playingId) return;
    setPlayingId(voiceId);
    try {
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: previewPhraseFor(settings.theirLang),
          voice: voiceId,
          speed: settings.speed,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Preview failed (${res.status})`);
      }
      const buf = await res.arrayBuffer();
      const url = URL.createObjectURL(new Blob([buf], { type: res.headers.get("Content-Type") || "audio/wav" }));
      if (audioRef.current) audioRef.current.pause();
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => setPlayingId(null);
      audio.onerror = () => setPlayingId(null);
      await audio.play();
    } catch (e) {
      setPlayingId(null);
      setErrMsg("Voice preview failed: " + (e as Error).message);
    }
  };

  const cloneWithElevenlabs = async () => {
    if (cloneState === "working") return;
    if (!settings.elevenKey) {
      setCloneState("error");
      setCloneMsg("Add your ElevenLabs API key in Settings first.");
      return;
    }
    const chunks = chunksRef.current;
    if (!chunks.length) {
      setCloneState("error");
      setCloneMsg("Record your voice sample first, then clone.");
      return;
    }
    setCloneState("working");
    setCloneMsg("");
    try {
      const rec = recorderRef.current;
      const sr = rec?.sampleRate ?? 48000;
      const audioBase64 = chunksToBase64Wav(chunks, sr);
      const res = await fetch("/api/voice/clone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: settings.elevenKey,
          name: "VoiceTrans - my voice",
          sampleBase64: audioBase64,
          mime: "audio/wav",
        }),
      });
      const data = (await res.json()) as { ok: boolean; voiceId?: string; error?: string };
      if (!data.ok || !data.voiceId) throw new Error(data.error || "Cloning failed");
      setCloneState("done");
      setCloneMsg("Cloned voice created. You can now select the cloned-voice engine in Settings.");
      // Immediately arm the cloned engine for one-click use
      onApply(
        { ...settings, engine: "elevenlabs", elevenVoiceId: data.voiceId },
        profile || { f0: 0, voice: "", reason: "" }
      );
    } catch (e) {
      setCloneState("error");
      setCloneMsg((e as Error).message);
    }
  };

  const useVoice = (voiceId: string) => {
    const p: VoiceProfile = profile
      ? { ...profile, voice: voiceId }
      : { f0: 0, voice: voiceId, reason: "Chosen by ear" };
    onApply({ ...settings, voice: voiceId, engine: "builtin" as Engine }, p);
  };

  const recording = phase === "recording";
  const ring = 2 * Math.PI * 26;
  const progress = recording ? (SAMPLE_SECONDS - countdown) / SAMPLE_SECONDS : 0;

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Match my voice</h2>
        <p className="sub">
          Record a short sample so VoiceTrans can find the preset that sits closest to your own pitch and speaks{" "}
          {languageName(settings.theirLang)} as authentically as possible. Everything runs in your browser; only a
          short preview request is sent to the speech service.
        </p>
        <p className="hint" style={{ marginBottom: 12 }}>
          Built-in voices are verified for native-quality <strong>Chinese</strong> and <strong>English</strong>.
          For other target languages, always preview first — for a truly native accent in any language, use the
          ElevenLabs cloned-voice option below.
        </p>

        <div className="record-card">
          <p className="read-aloud">{samplePhraseFor(settings.myLang)}</p>
          {recording ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 14 }}>
              <svg className="progress-ring" width="64" height="64">
                <circle cx="32" cy="32" r="26" fill="none" stroke="#e0e7ff" strokeWidth="6" />
                <circle
                  cx="32"
                  cy="32"
                  r="26"
                  fill="none"
                  stroke="#4f46e5"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={ring}
                  strokeDashoffset={ring * (1 - progress)}
                />
              </svg>
              <div>
                <div style={{ fontWeight: 800, fontSize: 15 }}>Recording... {countdown}s</div>
                <button className="btn-danger" style={{ marginTop: 8 }} onClick={() => void stopRecording()}>
                  Stop now
                </button>
              </div>
            </div>
          ) : (
            <button
              className="record-btn"
              onClick={() => void startRecording()}
              disabled={phase === "analyzing"}
            >
              {phase === "analyzing" ? "Analyzing your voice..." : phase === "done" ? "Record again" : "Start recording (10s)"}
            </button>
          )}
          {pitchText ? (
            <p className="f0-result">
              Detected: <strong>{pitchText}</strong>
              {profile ? ` — recommended preset: ${getVoice(profile.voice)?.label ?? profile.voice}. ${profile.reason}` : ""}
            </p>
          ) : null}
          {phase === "error" ? <p className="f0-result" style={{ color: "var(--danger)" }}>{errMsg}</p> : null}
        </div>

        {phase === "done" && profile ? (
          <>
            <h2 style={{ fontSize: 16 }}>Pick the voice the other side hears</h2>
            <p className="sub">
              Previews are spoken in {languageName(settings.theirLang)} so you can judge the accent as it will be
              heard. The recommended row best matches your {pitchText.toLowerCase()}.
            </p>
            <div className="voice-list">
              {VOICES.map((v) => (
                <div key={v.id} className={`voice-row ${v.id === profile.voice ? "recommended" : ""}`}>
                  <button
                    className={`play-btn ${playingId === v.id ? "playing" : ""}`}
                    onClick={() => void playPreview(v.id)}
                    disabled={!!playingId}
                    aria-label={`Preview ${v.label}`}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M8 5v14l11-7L8 5z" />
                    </svg>
                  </button>
                  <div className="v-info">
                    <div className="v-name">
                      {v.label}
                      {v.gender ? (
                        <span style={{ fontWeight: 400, color: "var(--muted)" }}>({v.gender})</span>
                      ) : null}
                    </div>
                    <div className="v-style">{v.style}</div>
                    <div className="v-tags">
                      {v.id === profile.voice ? <span className="v-tag rec">Best match for you</span> : null}
                      <span className="v-tag">~{v.f0} Hz</span>
                      {v.verifiedFor.map((l) => (
                        <span key={l} className="v-tag">
                          verified {l.toUpperCase()}
                        </span>
                      ))}
                    </div>
                  </div>
                  <button className="use-btn" onClick={() => useVoice(v.id)}>
                    Use
                  </button>
                </div>
              ))}
            </div>

            <div style={{ marginTop: 18 }}>
              <h2 style={{ fontSize: 16 }}>Want an exact clone instead?</h2>
              <p className="sub">
                With an ElevenLabs API key (add it in Settings), the sample you just recorded can be turned into a
                true multilingual clone of your voice. Optional — the matched preset above works without it.
              </p>
              <button className="btn-ghost" onClick={() => void cloneWithElevenlabs()} disabled={cloneState === "working"}>
                {cloneState === "working" ? "Cloning..." : "Clone with ElevenLabs (optional)"}
              </button>
              {cloneMsg ? (
                <p className="hint" style={{ marginTop: 8, color: cloneState === "error" ? "var(--danger)" : "var(--ok)" }}>
                  {cloneMsg}
                </p>
              ) : null}
            </div>
          </>
        ) : null}

        <div className="modal-actions">
          <button className="btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
