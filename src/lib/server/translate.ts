import { chatComplete } from "./zai";
import { languageName } from "../languages";

export interface TranslateResult {
  source: string;
  translation: string;
}

function parseLooseJson(raw: string): Record<string, string> | null {
  const cleaned = raw
    .replace(/^```(?:json)?/gim, "")
    .replace(/```$/gim, "")
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object") return parsed as Record<string, string>;
  } catch {
    /* fall through to regex extraction */
  }
  const source = /"source"\s*:\s*"([^"]+)"/.exec(cleaned)?.[1];
  const translation = /"translation"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(cleaned)?.[1];
  if (translation) {
    return { source: source || "und", translation: JSON.parse(`"${translation}"`) };
  }
  return null;
}

const SYSTEM = `You are the translation engine of a real-time speech interpreter.
You receive one spoken utterance (already transcribed) and a target language.
Translate it faithfully, naturally and conversationally, the way a live human interpreter would speak.
Keep the tone and register of the speaker. Never add explanations, notes, transliteration or quotes.
Reply with STRICT JSON only, no markdown fences, in exactly this shape:
{"source":"<ISO 639-1 code of the language the utterance was spoken in>","translation":"<the translated text>"}`;

export async function translateUtterance(
  text: string,
  targetLang: string,
  hintSourceLang?: string
): Promise<TranslateResult> {
  const target = languageName(targetLang);
  const hint = hintSourceLang ? ` The utterance is expected to be in ${languageName(hintSourceLang)}.` : "";
  const user = `Target language: ${target}.${hint}\nUtterance: """${text.slice(0, 2000)}"""`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await chatComplete(SYSTEM, user);
    const parsed = parseLooseJson(raw);
    if (parsed && typeof parsed.translation === "string" && parsed.translation.trim()) {
      return {
        source: (parsed.source || hintSourceLang || "und").slice(0, 8),
        translation: parsed.translation.trim(),
      };
    }
  }
  // Last resort: ask for a plain translation without JSON
  const plain = await chatComplete(
    "You are a live interpreter. Output ONLY the translation, nothing else.",
    `Translate to ${target}:\n"""${text.slice(0, 2000)}"""`,
  );
  if (!plain.trim()) throw new Error("Translation returned empty");
  return { source: hintSourceLang || "und", translation: plain.trim().replace(/^["']|["']$/g, "") };
}
