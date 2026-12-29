# VoiceTrans — Real-time Voice-Preserving Interpreter

VoiceTrans is a real-time two-way speech interpreter. You talk in your language; the other
side hears the translation **in a voice matched to yours** (or a true clone of your voice)
with the target language's authentic pronunciation. When they answer, their words appear
for you as **live captions in your language** while the conversation flows.

```
 You speak "Where is the subway?"          They reply "最近的地铁站在前面。"
        │                                            │
        ▼                                            ▼
 ASR → translate → TTS in your voice       ASR → translate → live caption
        │                                    "The subway station is ahead."
        ▼
 Speaker plays "地铁站在哪里？" spoken
 in your matched voice
```

## Features

- **Two-way interpretation** — Auto mode detects the language of every utterance and
  routes it (you → spoken translation in your voice; them → on-screen captions).
  Manual mode gives you two buttons ("You speak" / "They speak") for absolute control.
- **Voice preservation** — a 10-second voice sample is analyzed in your browser (median
  pitch estimation) and the closest built-in voice preset is recommended, so translations
  sound like *you*, not a generic robot. Optional **true voice cloning** via ElevenLabs
  (bring your own API key): translations are then spoken by a multilingual clone of your
  actual voice with native pronunciation in the target language.
- **Live interim captions** — while someone is still talking, partial speech is
  transcribed every ~3 s so you can start reading before they finish.
- **Vibrant chat UI** — gradient header, chat bubbles with speaker avatars, language
  chips, replay buttons, level meter, status pill. Laptop-first, responsive for phones.
- **Transcript persistence** — the conversation history is stored in your browser's
  localStorage (last 80 messages); settings persist too.
- **Resilient backend** — the server uses the z-ai SDK with automatic CLI fallback and
  rate-limit retries; failed utterances stay in the transcript with a Retry button.

## Verified language support

Translation (LLM) supports 16 languages out of the box (English, Chinese, Spanish,
French, German, Japanese, Korean, Portuguese, Russian, Italian, Arabic, Hindi, Thai,
Vietnamese, Dutch, Turkish).

Speech synthesis with the **built-in** engine was verified by generating samples and
transcribing them back:

| Target language | Built-in voices |
| --- | --- |
| Chinese (Mandarin) | native-quality with every voice |
| English | verified intelligible (Jam, Douji) |
| Other languages | preview first — for a truly native accent, use the ElevenLabs cloned-voice engine |

## Quick start

Requirements: Node.js 18+ (tested on Node 24), npm.

```bash
npm install
npm run dev
# open http://localhost:3000
```

The app calls z-ai services (ASR / translation / TTS) server-side through
`z-ai-web-dev-sdk` and falls back to the `z-ai` CLI when the SDK is unavailable.

### Voice service credentials

The z-ai SDK authenticates with a `.z-ai-config` JSON file containing at least
`baseUrl` and `apiKey`. On startup it looks in this order:

1. the app directory (`<project>/.z-ai-config`)
2. your home directory (`~/.z-ai-config`)
3. the system path (`/etc/.z-ai-config`)

If the file is missing, the UI shows a "Voice services are not configured on this
host" banner and every speech/translation request fails with that message. Environments
that already provide the file (such as the z-ai development sandbox) work with no extra
setup; on any other machine or host, place a valid `.z-ai-config` where the SDK can find
it before starting the server. The file holds service credentials — never commit it to
git and never bundle it into a public deployment.

### Optional: true voice cloning (ElevenLabs)

1. Create an API key at elevenlabs.io (Starter tier or above for instant cloning).
2. In VoiceTrans: **Settings → Voice engine → Cloned voice (ElevenLabs)**, paste the key.
3. Open **Match my voice**, record the 10-second sample, then press
   **Clone with ElevenLabs**. The created voice ID is stored in your browser only; the
   server just proxies each request and never persists the key.

If ElevenLabs is unreachable or the key is invalid, the app automatically degrades to the
built-in matched voice for that turn and tells you in a toast.

## How the voice match works

`src/lib/audio/pitch.ts` implements time-domain autocorrelation over the recorded sample
(16 kHz mono) and returns the median F0 of voiced frames. `src/lib/voices.ts` stores the
measured median pitch of every built-in preset (measured with
`scripts/measure-voices.mjs`) and recommends the preset with the smallest log-distance to
your pitch, preferring voices verified in your target language. You can always preview
each preset in the target language and pick by ear.

Measured presets: Tongtong ~246 Hz, Chuichui ~229 Hz, Kazi ~219 Hz, Douji ~258 Hz,
Luodo ~262 Hz, Jam ~267 Hz, Xiaochen ~125 Hz.

## Architecture

```
src/
  app/
    page.tsx                 # renders the client app
    api/interpret/route.ts   # ASR → language routing → translation → TTS
    api/transcribe/route.ts  # interim live captions (ASR only)
    api/tts/route.ts         # voice previews
    api/voice/clone/route.ts # optional ElevenLabs instant cloning proxy
    api/health/route.ts
  components/
    VoiceTransApp.tsx        # session state, VAD, playback queue, UI shell
    Transcript.tsx           # chat bubbles
    SettingsPanel.tsx        # languages, mode, voice, engine
    VoiceSetup.tsx           # record sample → pitch match → previews → clone
  lib/
    audio/recorder.ts        # AudioWorklet microphone capture (native sample rate)
    audio/wav.ts             # resample to 16 kHz, WAV encode, base64
    audio/pitch.ts           # autocorrelation F0 estimator
    server/zai.ts            # SDK + CLI fallback, retries for ASR/TTS/LLM
    server/translate.ts      # strict-JSON translation with detected source language
    server/tts.ts            # chunked synthesis, WAV concat, ElevenLabs engine
    server/wav.ts            # WAV parsing/concatenation, sentence chunking
```

The browser records via an AudioWorklet, applies energy-based VAD with a noise-floor
EMA (600 ms pre-roll, ~1 s silence hangover, 22 s max utterance), downsamples to
16 kHz WAV, and posts each finished utterance to `/api/interpret`. Interim snapshots
are posted to `/api/transcribe` every 3 seconds during long speech.

## Testing scripts

```bash
node scripts/test-sdk.mjs        # smoke-test ASR + TTS + LLM services
node scripts/measure-voices.mjs  # measure each preset's pitch + language support
node scripts/test-e2e.mjs        # run the interpret pipeline on sample audio
```

## Notes and limitations

- The microphone requires a secure context: use `https://` or `http://localhost`.
- The z-ai services have rate limits; very rapid back-to-back utterances may take a few
  extra seconds while the client retries. Failed turns can be replayed with Retry.
- Audio you speak is processed by the configured speech services; the transcript is kept
  only in your browser. Nothing is stored server-side.
- The ElevenLabs API key, if provided, is kept in localStorage and sent per-request to
  the server-side proxy only.

## Roadmap

- [ ] Mobile app packaging (the UI is already responsive; next step is a PWA wrapper)
- [ ] WebSocket streaming for word-level interim captions
- [ ] On-device VAD tuning presets (noisy restaurant / quiet office)
- [ ] Conversation transcript export

---

Built with Next.js 15 + TypeScript. Voice services: z-ai (ASR, TTS, LLM) with optional
ElevenLabs cloning.
