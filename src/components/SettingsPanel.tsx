"use client";

import { useState } from "react";
import { LANGUAGES } from "@/lib/languages";
import { VOICES } from "@/lib/voices";
import type { Engine, Mode, Settings } from "./types";

interface Props {
  settings: Settings;
  onApply: (s: Settings) => void;
  onClose: () => void;
}

export default function SettingsPanel({ settings, onApply, onClose }: Props) {
  const [draft, setDraft] = useState<Settings>({ ...settings });

  const setLang = (which: "myLang" | "theirLang", code: string) => {
    setDraft((d) => {
      const next = { ...d, [which]: code };
      // keep the two languages different at all times
      if (next.myLang === next.theirLang) {
        next[which === "myLang" ? "theirLang" : "myLang"] = code === "en" ? "zh" : "en";
      }
      return next;
    });
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Conversation settings</h2>
        <p className="sub">
          Choose the language pair and how utterances are routed. The person you talk with does not need this
          app — they just talk to you and hear the speaker output.
        </p>

        <div className="two-col">
          <div className="field">
            <label htmlFor="myLang">My language (I speak and read this)</label>
            <select id="myLang" value={draft.myLang} onChange={(e) => setLang("myLang", e.target.value)}>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} — {l.native}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="theirLang">Their language (my speech is translated into this)</label>
            <select id="theirLang" value={draft.theirLang} onChange={(e) => setLang("theirLang", e.target.value)}>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} — {l.native}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <label>Routing mode</label>
          <div className="radio-row">
            <button
              className={draft.mode === "auto" ? "active" : ""}
              onClick={() => setDraft({ ...draft, mode: "auto" as Mode })}
            >
              Auto — route by spoken language
            </button>
            <button
              className={draft.mode === "manual" ? "active" : ""}
              onClick={() => setDraft({ ...draft, mode: "manual" as Mode })}
            >
              Manual — I pick who is talking
            </button>
          </div>
          <p className="hint">
            Auto detects the language of each utterance: {draft.myLang.toUpperCase()} utterances are treated as
            yours and spoken aloud in their language; everything else is captioned for you. Manual gives you two
            reliable buttons if both of you speak fragments of the same language.
          </p>
        </div>

        <div className="two-col">
          <div className="field">
            <label htmlFor="voice">Voice for my translations</label>
            <select id="voice" value={draft.voice} onChange={(e) => setDraft({ ...draft, voice: e.target.value })}>
              {VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label} — {v.style}
                </option>
              ))}
            </select>
            <p className="hint">
              Run &quot;Match my voice&quot; to pick the preset closest to your own pitch, or enable a cloned
              voice below.
            </p>
          </div>
          <div className="field">
            <label htmlFor="speed">Speaking speed ({draft.speed.toFixed(2)}x)</label>
            <input
              id="speed"
              type="range"
              min={0.6}
              max={1.6}
              step={0.05}
              value={draft.speed}
              onChange={(e) => setDraft({ ...draft, speed: Number(e.target.value) })}
            />
            <p className="hint">Match how quickly you normally talk.</p>
          </div>
        </div>

        <div className="field">
          <label>Voice engine</label>
          <div className="radio-row">
            <button
              className={draft.engine === "builtin" ? "active" : ""}
              onClick={() => setDraft({ ...draft, engine: "builtin" as Engine })}
            >
              Built-in voice match (no key needed)
            </button>
            <button
              className={draft.engine === "elevenlabs" ? "active" : ""}
              onClick={() => setDraft({ ...draft, engine: "elevenlabs" as Engine })}
            >
              Cloned voice (ElevenLabs)
            </button>
          </div>
          {draft.engine === "elevenlabs" ? (
            <>
              <div className="field" style={{ marginTop: 10 }}>
                <label htmlFor="elevenKey">ElevenLabs API key (kept in this browser only)</label>
                <input
                  id="elevenKey"
                  type="password"
                  placeholder="sk_..."
                  value={draft.elevenKey}
                  onChange={(e) => setDraft({ ...draft, elevenKey: e.target.value.trim() })}
                />
              </div>
              <div className="field">
                <label htmlFor="elevenVoice">Cloned voice ID</label>
                <input
                  id="elevenVoice"
                  type="text"
                  placeholder="Create it with 'Match my voice' → Clone step, or paste an existing voice id"
                  value={draft.elevenVoiceId}
                  onChange={(e) => setDraft({ ...draft, elevenVoiceId: e.target.value.trim() })}
                />
              </div>
              <p className="hint">
                With a key, translations are spoken by a true clone of your voice in the target language
                (multilingual model). If ElevenLabs is unavailable the app falls back to the built-in matched
                voice automatically.
              </p>
            </>
          ) : null}
        </div>

        <div className="modal-actions">
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn-primary"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
          >
            Save settings
          </button>
        </div>
      </div>
    </div>
  );
}
