export interface VoiceOption {
  id: string;
  /** Short human label shown in the picker */
  label: string;
  /** Descriptive style from the TTS engine */
  style: string;
  /** Perceived gender, only set where verified (measured pitch + listening) */
  gender?: "female" | "male";
  /**
   * Median speaking pitch in Hz, measured on generated samples with the same
   * autocorrelation estimator the in-app voice-match uses
   * (see scripts/measure-voices.mjs).
   */
  f0: number;
  /** Language codes whose pronunciation was verified intelligible for this voice */
  verifiedFor: string[];
}

/**
 * Voice catalog for the built-in z-ai TTS engine.
 *
 * Verified by generating samples and transcribing them back:
 *  - every voice renders Chinese natively;
 *  - jam and douji render English with perfect intelligibility;
 *  - Spanish with a Chinese voice was NOT intelligible in testing, so for
 *    other languages the UI marks built-in output as "preview first" and
 *    recommends the ElevenLabs multilingual clone for true native accents.
 */
export const VOICES: VoiceOption[] = [
  { id: "tongtong", label: "Tongtong", style: "Warm and friendly", gender: "female", f0: 246, verifiedFor: ["zh"] },
  { id: "chuichui", label: "Chuichui", style: "Lively and bright", gender: "female", f0: 229, verifiedFor: ["zh"] },
  { id: "xiaochen", label: "Xiaochen", style: "Steady and professional", gender: "male", f0: 125, verifiedFor: ["zh"] },
  { id: "kazi", label: "Kazi", style: "Clear and standard", gender: "female", f0: 219, verifiedFor: ["zh"] },
  { id: "douji", label: "Douji", style: "Natural and smooth", f0: 258, verifiedFor: ["zh", "en"] },
  { id: "luodo", label: "Luodo", style: "Expressive and engaging", f0: 262, verifiedFor: ["zh"] },
  { id: "jam", label: "Jam", style: "British delivery, formal register", f0: 267, verifiedFor: ["zh", "en"] },
];

export const VOICE_IDS = VOICES.map((v) => v.id);

export function getVoice(id: string): VoiceOption | undefined {
  return VOICES.find((v) => v.id === id);
}

/**
 * Pick the preset whose measured pitch sits closest to the user's own
 * median speaking pitch (geometric distance), preferring a voice verified
 * in the target language when the pitch distance is comparable.
 */
export function recommendVoice(userF0: number, theirLang: string): { voice: string; reason: string } {
  const scored = VOICES.map((v) => {
    const distance = Math.abs(Math.log2(userF0 / v.f0));
    const verifiedBonus = v.verifiedFor.includes(theirLang) ? 0.18 : 0;
    return { id: v.id, score: distance - verifiedBonus, distance, verified: v.verifiedFor.includes(theirLang) };
  }).sort((a, b) => a.score - b.score);
  const best = scored[0];
  const v = getVoice(best.id)!;
  const reason =
    `Closest measured match to your speaking pitch (${Math.round(userF0)} Hz)` +
    (best.verified ? ` and it is verified to speak ${theirLang.toUpperCase()} clearly.` : ".");
  return { voice: best.id, reason };
}

/** Phrase used to preview a voice in the language the recipient will hear. */
export function previewPhraseFor(lang: string): string {
  switch (lang) {
    case "zh": return "你好，这是用你的音色说出的翻译，很高兴认识你。";
    case "en": return "Hello, this is the translated voice speaking on your behalf.";
    case "es": return "Hola, así suena tu voz traducida al español.";
    case "fr": return "Bonjour, voici votre voix traduite en français.";
    case "de": return "Hallo, so klingt deine übersetzte Stimme.";
    case "ja": return "こんにちは、これが翻訳された声です。はじめまして。";
    case "ko": return "안녕하세요, 이것이 번역된 목소리입니다.";
    case "pt": return "Olá, assim soa a sua voz traduzida.";
    case "ru": return "Здравствуйте, вот как звучит переведённый голос.";
    case "it": return "Ciao, così suona la tua voce tradotta.";
    default: return "Hello, this is the translated voice speaking on your behalf.";
  }
}

/** Phrase the user reads while recording their voice-match sample. */
export function samplePhraseFor(lang: string): string {
  switch (lang) {
    case "zh": return "今天天气很好，我正在录制一段声音样本，用来让翻译匹配我自己的音色。";
    case "en": return "The quick brown fox jumps over the lazy dog while I record my voice sample for the translator.";
    case "es": return "Estoy grabando una muestra de mi voz para que el traductor reconozca mi timbre.";
    case "fr": return "Je suis en train d'enregistrer un échantillon de ma voix pour le traducteur.";
    case "de": return "Ich nehme gerade eine Sprachprobe auf, damit der Übersetzer meine Stimme erkennt.";
    default: return "The quick brown fox jumps over the lazy dog while I record my voice sample for the translator.";
  }
}
