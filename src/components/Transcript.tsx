"use client";

import { useEffect, useRef } from "react";
import { languageShort } from "@/lib/languages";
import type { Message } from "./types";

interface Props {
  messages: Message[];
  myLang: string;
  theirLang: string;
  interimText: string | null;
  interimSide: "me" | "them" | null;
  onReplay: (id: string) => void;
  onRetry: (id: string) => void;
}

function Avatar({ side }: { side: "me" | "them" }) {
  return (
    <div className={`avatar ${side}`} aria-hidden="true">
      {side === "me" ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 12a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4Zm0 2.1c-3.6 0-7.2 1.8-7.2 4.5v1.8h14.4v-1.8c0-2.7-3.6-4.5-7.2-4.5Z" />
        </svg>
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <path d="M4 13.5a8 8 0 0 1 16 0v2a4 4 0 0 1-4 4h-2.2a2.3 2.3 0 0 0-.6-1l-1.2-1.3a1.5 1.5 0 0 0-2.2 2.1l.4.4H8a4 4 0 0 1-4-4v-2.2Zm5.5-1.5a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Zm5 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Z" />
        </svg>
      )}
    </div>
  );
}

export default function Transcript({ messages, myLang, theirLang, interimText, interimSide, onReplay, onRetry }: Props) {
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, interimText]);

  if (messages.length === 0 && !interimText) {
    return (
      <div className="empty-state">
        <h2>Real-time two-way interpreter</h2>
        <p>
          Speak in {languageShort(myLang)} — the other side hears it in {languageShort(theirLang)} in a voice
          matched to yours. When they reply in {languageShort(theirLang)}, you read live captions in {languageShort(myLang)}.
        </p>
        <ol className="steps">
          <li>Pick your two languages and conversation mode (Auto routing or Manual buttons).</li>
          <li>Run &quot;Match my voice&quot; once so translations carry a voice close to your own.</li>
          <li>Press the microphone, start talking, and read the transcript as the conversation flows.</li>
        </ol>
      </div>
    );
  }

  return (
    <>
      {messages.map((m) => (
        <div key={m.id} className={`bubble-row ${m.side}`}>
          <Avatar side={m.side} />
          {m.state === "pending" ? (
            <div className="bubble pending">
              <span className="spinner" />
              <span>{m.pendingLabel || "Transcribing and translating..."}</span>
            </div>
          ) : m.state === "error" ? (
            <div className="bubble error-bubble">
              <span>
                <strong>Could not process this utterance.</strong> {m.errorText}
              </span>
              <button onClick={() => onRetry(m.id)}>Retry</button>
            </div>
          ) : (
            <div className="bubble">
              {m.side === "me" && m.original ? <span className="original">{m.original}</span> : null}
              <span className="translated">{m.translated}</span>
              {m.side === "them" && m.original ? <span className="original">{m.original}</span> : null}
              <div className="bubble-meta">
                {m.side === "me" ? (
                  <>
                    <span className="chip">
                      {languageShort(m.sourceLang || myLang)} → {languageShort(m.targetLang || theirLang)}
                    </span>
                    {m.voiceUsed ? <span className="chip voice-chip">In your voice ({m.voiceUsed})</span> : null}
                    {m.canReplay ? (
                      <button className="replay-btn" onClick={() => onReplay(m.id)}>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M8 5v14l11-7L8 5z" />
                        </svg>
                        Replay
                      </button>
                    ) : null}
                  </>
                ) : (
                  <>
                    <span className="chip">
                      Heard in {languageShort(m.targetLang || myLang)}
                    </span>
                    {m.sourceLang && m.sourceLang !== "und" ? (
                      <span className="chip">They spoke {languageShort(m.sourceLang)}</span>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      ))}

      {interimText && interimText.trim() ? (
        <div className={`bubble-row ${interimSide || "them"}`}>
          <Avatar side={interimSide || "them"} />
          <div className="bubble interim">
            <span className="translated">{interimText}</span>
            <div className="bubble-meta">
              <span className="chip">live</span>
            </div>
          </div>
        </div>
      ) : null}

      <div ref={endRef} />
    </>
  );
}
