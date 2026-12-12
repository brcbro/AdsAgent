import fs from "node:fs";
import { WordTimestamp } from "@ai-ads/core";
import { config } from "./config.js";
import { proportionalWords } from "./timing.js";
import { toSpokenGerman } from "./pronunciation.js";
import { probeMediaDurationMs } from "./media-exec.js";

const BASE = "https://api.elevenlabs.io";

interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

export interface TtsResult {
  durationMs: number;
  words: WordTimestamp[];
  timestampSource: "elevenlabs" | "estimated";
}

/** What a narration take depends on; a saved take is reused only when all of it matches. */
export type NarrationRequest = { scriptDe: string; modelId: string; voiceId: string; languageCode: string;
  /** "<dictionary id>:<version id>" when a pronunciation dictionary is used. */
  dictionary?: string };

/** The voice is the project's own ElevenLabs voice when it has one, otherwise ELEVENLABS_VOICE_ID. */
export function narrationRequest(scriptDe: string, voiceId?: string): NarrationRequest {
  const dictionary = config.elevenLabsDictionary();
  return { scriptDe, modelId: config.elevenLabsModel(), voiceId: voiceId || config.elevenLabsVoiceId(), languageCode: config.elevenLabsLanguage(),
    ...(dictionary ? { dictionary: `${dictionary.id}:${dictionary.versionId ?? ""}` } : {}) };
}

export function voiceMatchesRequest(saved: { scriptDe?: string; modelId?: string; voiceId?: string; languageCode?: string; dictionary?: string },
  request: NarrationRequest): boolean {
  return saved.scriptDe === request.scriptDe && saved.modelId === request.modelId &&
    saved.voiceId === request.voiceId && saved.languageCode === request.languageCode &&
    (saved.dictionary ?? "") === (request.dictionary ?? "");
}

export function ttsPathFor(audioPath: string): string {
  return audioPath.replace(/\.[^.]+$/, ".tts.json");
}

/**
 * The saved take when it can be reused instead of buying a new one: the audio exists, its timings were
 * written after it (a crash between the two would pair new audio with old timings), and the text, voice,
 * model and language all match. Reusing the exact audio also lets HeyGen's checkpoint (keyed on the
 * audio bytes) resume or reuse the avatar video instead of paying for another.
 */
export function reusableTts(
  saved: unknown,
  request: NarrationRequest,
  audio: { exists: boolean; mtimeMs?: number },
  timingsMtimeMs?: number,
): TtsResult | undefined {
  if (!audio.exists || !saved || typeof saved !== "object") return undefined;
  const s = saved as Partial<TtsResult> & Partial<NarrationRequest>;
  if (!voiceMatchesRequest(s, request)) return undefined;
  if (!Array.isArray(s.words) || !s.words.length || !(Number(s.durationMs) > 0)) return undefined;
  if (audio.mtimeMs !== undefined && timingsMtimeMs !== undefined && timingsMtimeMs + 1 < audio.mtimeMs) return undefined;
  return { durationMs: Number(s.durationMs), words: s.words, timestampSource: s.timestampSource === "elevenlabs" ? "elevenlabs" : "estimated" };
}

/** Reads `<audio>.tts.json` next to `audioPath` and returns it when {@link reusableTts} accepts it. */
export function loadReusableNarration(audioPath: string, request: NarrationRequest): TtsResult | undefined {
  const timings = ttsPathFor(audioPath);
  if (!fs.existsSync(audioPath) || !fs.existsSync(timings)) return undefined;
  try {
    return reusableTts(JSON.parse(fs.readFileSync(timings, "utf8")), request,
      { exists: true, mtimeMs: fs.statSync(audioPath).mtimeMs }, fs.statSync(timings).mtimeMs);
  } catch {
    return undefined; // An unreadable cache means fresh narration.
  }
}

// Audio first, avatar second: HeyGen is driven by this audio, so the German
// voice is always ElevenLabs and the avatar length always matches the audio.
export async function synthesize(text: string, outPath: string, voiceOverride?: string): Promise<TtsResult> {
  const apiKey = config.elevenLabsApiKey();
  const voiceId = voiceOverride || config.elevenLabsVoiceId();
  const dictionary = config.elevenLabsDictionary();
  const modelId = config.elevenLabsModel();
  const languageCode = config.elevenLabsLanguage();
  const spoken = toSpokenGerman(text);
  const maxChars = config.elevenLabsMaxChars();
  if (spoken.length > maxChars) {
    throw new Error(`Narration is ${spoken.length} characters; the limit per request is ${maxChars} (ELEVENLABS_MAX_CHARS). Shorten the script or raise the limit.`);
  }
  // A pronunciation dictionary (brand names, English words) applies its phoneme rules on v4, v4_turbo, v3 and flash_v2.
  const requestBody = JSON.stringify({ text: spoken, model_id: modelId, language_code: languageCode,
    ...(dictionary ? { pronunciation_dictionary_locators: [{ pronunciation_dictionary_id: dictionary.id,
      ...(dictionary.versionId ? { version_id: dictionary.versionId } : {}) }] } : {}) });
  const timingsPath = ttsPathFor(outPath);
  // Old timings must never sit next to new audio, even if this request fails half-way.
  if (fs.existsSync(timingsPath)) fs.unlinkSync(timingsPath);
  const persist = (result: TtsResult): TtsResult => {
    fs.writeFileSync(timingsPath, JSON.stringify({
      scriptDe: text, voiceId, modelId, languageCode,
      ...(dictionary ? { dictionary: `${dictionary.id}:${dictionary.versionId ?? ""}` } : {}), ...result,
    }, null, 2));
    return result;
  };

  const withTimestamps = await fetch(
    `${BASE}/v1/text-to-speech/${voiceId}/with-timestamps?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
      body: requestBody,
      signal: AbortSignal.timeout(120_000),
    },
  );

  if (withTimestamps.ok) {
    const data = (await withTimestamps.json()) as {
      audio_base64: string;
      alignment?: Alignment | null;
      normalized_alignment?: Alignment | null;
    };
    fs.writeFileSync(outPath, Buffer.from(data.audio_base64, "base64"));
    const alignment = data.normalized_alignment ?? data.alignment;
    if (!alignment?.characters?.length) {
      const durationMs = await probeDurationMs(outPath);
      return persist({ durationMs, words: proportionalWords(spoken, durationMs), timestampSource: "estimated" });
    }
    const words = wordsFromAlignment(alignment);
    const durationMs = Math.round(
      (alignment.character_end_times_seconds.at(-1) ?? 0) * 1000,
    );
    return persist({ durationMs, words, timestampSource: "elevenlabs" });
  }

  if (![400, 404, 422].includes(withTimestamps.status)) {
    throw new Error(`ElevenLabs TTS failed: ${withTimestamps.status} ${await withTimestamps.text()}`);
  }

  // Some models/plans may not support the timestamps endpoint — fall back to
  // plain synthesis with proportional word timing. whisperX forced alignment
  // is the planned upgrade if this path is hit in practice.
  const plain = await fetch(
    `${BASE}/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
      body: requestBody,
      signal: AbortSignal.timeout(120_000),
    },
  );
  if (!plain.ok) {
    throw new Error(`ElevenLabs TTS failed: ${plain.status} ${await plain.text()}`);
  }
  fs.writeFileSync(outPath, Buffer.from(await plain.arrayBuffer()));
  const durationMs = await probeDurationMs(outPath);
  return persist({ durationMs, words: proportionalWords(spoken, durationMs), timestampSource: "estimated" });
}

function wordsFromAlignment(alignment: Alignment): WordTimestamp[] {
  const words: WordTimestamp[] = [];
  let current = "";
  let startMs = 0;
  for (let i = 0; i < alignment.characters.length; i++) {
    const ch = alignment.characters[i];
    if (/\s/.test(ch)) {
      if (current) {
        words.push({
          word: current,
          startMs,
          endMs: Math.round(alignment.character_end_times_seconds[i - 1] * 1000),
        });
        current = "";
      }
    } else {
      if (!current) startMs = Math.round(alignment.character_start_times_seconds[i] * 1000);
      current += ch;
    }
  }
  if (current) {
    words.push({
      word: current,
      startMs,
      endMs: Math.round((alignment.character_end_times_seconds.at(-1) ?? 0) * 1000),
    });
  }
  return words;
}

async function probeDurationMs(file: string): Promise<number> {
  return probeMediaDurationMs(file);
}
