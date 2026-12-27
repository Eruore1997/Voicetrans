export interface Language {
  code: string;
  name: string;
  native: string;
}

/** Languages selectable in the UI. Translation (LLM) supports all of them;
 *  TTS native-quality is currently strongest for zh and en (see voices.ts). */
export const LANGUAGES: Language[] = [
  { code: "en", name: "English", native: "English" },
  { code: "zh", name: "Chinese (Mandarin)", native: "中文" },
  { code: "es", name: "Spanish", native: "Español" },
  { code: "fr", name: "French", native: "Français" },
  { code: "de", name: "German", native: "Deutsch" },
  { code: "ja", name: "Japanese", native: "日本語" },
  { code: "ko", name: "Korean", native: "한국어" },
  { code: "pt", name: "Portuguese", native: "Português" },
  { code: "ru", name: "Russian", native: "Русский" },
  { code: "it", name: "Italian", native: "Italiano" },
  { code: "ar", name: "Arabic", native: "العربية" },
  { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "th", name: "Thai", native: "ไทย" },
  { code: "vi", name: "Vietnamese", native: "Tiếng Việt" },
  { code: "nl", name: "Dutch", native: "Nederlands" },
  { code: "tr", name: "Turkish", native: "Türkçe" },
];

export function languageName(code: string): string {
  const l = LANGUAGES.find((x) => x.code === code);
  return l ? l.name : code;
}

export function languageLabel(code: string): string {
  const l = LANGUAGES.find((x) => x.code === code);
  return l ? `${l.name} (${l.native})` : code;
}

export function languageShort(code: string): string {
  return code.toUpperCase();
}
