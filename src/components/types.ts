export type Mode = "auto" | "manual";
export type Engine = "builtin" | "elevenlabs";
export type Side = "me" | "them";

export interface Settings {
  /** The language the user speaks natively and reads captions in */
  myLang: string;
  /** The language the other person speaks; user's speech is translated into it */
  theirLang: string;
  mode: Mode;
  voice: string;
  speed: number;
  engine: Engine;
  elevenKey: string;
  elevenVoiceId: string;
}

export interface VoiceProfile {
  f0: number;
  voice: string;
  reason: string;
  clonedVoiceId?: string;
}

export interface Message {
  id: string;
  side: Side;
  /** What was actually said (transcript) */
  original?: string;
  /** The translation shown in the bubble */
  translated: string;
  sourceLang?: string;
  targetLang?: string;
  state: "pending" | "final" | "error";
  errorText?: string;
  /** Chip label shown while pending (e.g. "Detecting who is speaking...") */
  pendingLabel?: string;
  canReplay?: boolean;
  voiceUsed?: string;
  ts: number;
}

export interface InterpretResponse {
  ok: boolean;
  speaker?: Side;
  transcript?: string;
  sourceLang?: string;
  translated?: string;
  targetLang?: string;
  targetLangName?: string;
  audio?: string;
  audioMime?: string;
  voiceUsed?: string;
  engineUsed?: string;
  degradedNotice?: string;
  error?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  myLang: "en",
  theirLang: "zh",
  mode: "auto",
  voice: "tongtong",
  speed: 1,
  engine: "builtin",
  elevenKey: "",
  elevenVoiceId: "",
};
