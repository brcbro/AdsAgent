import path from "node:path";
import dotenv from "dotenv";
import { HEYGEN_ENGINE_PREFERENCES, MOTION_PRESETS, REPO_ROOT, type HeyGenEnginePreference } from "@ai-ads/core";

dotenv.config({ path: path.join(REPO_ROOT, ".env") });

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(`Missing ${name} — copy .env.example to .env and fill it in.`);
  }
  return v;
}

export const config = {
  llmProvider: (): "anthropic" | "openrouter" => {
    const provider = process.env.LLM_PROVIDER || (process.env.ANTHROPIC_API_KEY ? "anthropic" : "openrouter");
    if (provider !== "anthropic" && provider !== "openrouter") {
      throw new Error(`Unsupported LLM_PROVIDER: ${provider}`);
    }
    return provider;
  },
  anthropicApiKey: () => required("ANTHROPIC_API_KEY"),
  anthropicModel: () => process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
  openRouterApiKey: () => required("OPENROUTER_API_KEY"),
  openRouterModel: () => process.env.OPENROUTER_MODEL ?? "anthropic/claude-sonnet-4.6",
  elevenLabsApiKey: () => required("ELEVENLABS_API_KEY"),
  elevenLabsVoiceId: () => required("ELEVENLABS_VOICE_ID"),
  elevenLabsModel: () => process.env.ELEVENLABS_MODEL || "eleven_v4",
  elevenLabsLanguage: () => process.env.ELEVENLABS_LANGUAGE || "de",
  /** Speech to text for imported videos. */
  elevenLabsTranscribeModel: () => process.env.ELEVENLABS_STT_MODEL || "scribe_v2",
  /** ElevenLabs pronunciation dictionary (ELEVENLABS_PRONUNCIATION_DICTIONARY_ID [+ _VERSION_ID]); unset = none. */
  elevenLabsDictionary: (): { id: string; versionId?: string } | undefined => {
    const id = process.env.ELEVENLABS_PRONUNCIATION_DICTIONARY_ID?.trim();
    return id ? { id, versionId: process.env.ELEVENLABS_PRONUNCIATION_DICTIONARY_VERSION_ID?.trim() || undefined } : undefined;
  },
  /** Per-request cap on spoken characters; stops a runaway script from spending credits. */
  elevenLabsMaxChars: () => Number(process.env.ELEVENLABS_MAX_CHARS) || 3000,
  heygenApiKey: () => required("HEYGEN_API_KEY"),
  heygenAvatarId: () => required("HEYGEN_AVATAR_ID"),
  /** ElevenLabs model HeyGen uses to speak the script (HeyGen generates the audio, ElevenLabs is its voice engine). */
  heygenVoiceModel: () => process.env.HEYGEN_VOICE_MODEL || "eleven_v4",
  /**
   * HeyGen avatar engine. "auto" (default) picks the newest one each look supports:
   * avatar_v → heygen-avatar-6 → avatar_iv → avatar_iii. A named engine is used when the look supports it,
   * otherwise the next one in that order.
   */
  heygenEngine: (): HeyGenEnginePreference => {
    const v = (process.env.HEYGEN_ENGINE || "auto").trim();
    if (!(HEYGEN_ENGINE_PREFERENCES as readonly string[]).includes(v)) {
      throw new Error(`Unsupported HEYGEN_ENGINE: ${v} (use ${HEYGEN_ENGINE_PREFERENCES.join(", ")})`);
    }
    return v as HeyGenEnginePreference;
  },
  /** Avatar V only: engine.more_blinking for more natural blinking. Off unless HEYGEN_MORE_BLINKING=true. */
  heygenMoreBlinking: () => flag("HEYGEN_MORE_BLINKING") ?? false,
  /** Default motion preset (core MOTION_PRESETS id) for projects without their own; unset = no motion prompt. */
  heygenMotionPreset: (): string | undefined => {
    const v = process.env.HEYGEN_MOTION_PRESET?.trim();
    if (!v || v === "none") return undefined;
    if (!MOTION_PRESETS.some((p) => p.id === v)) throw new Error(`Unknown HEYGEN_MOTION_PRESET: ${v} (use ${MOTION_PRESETS.map((p) => p.id).join(", ")} or none)`);
    return v;
  },
  /** Default film grain 0–20 for projects without their own (LOOK_GRAIN); unset = 0. */
  lookGrain: () => clampNumber(process.env.LOOK_GRAIN, 0, 20) ?? 0,
  /** Default colour matching of the presenter to the B-roll (LOOK_MATCH_COLOR); unset = off. */
  lookMatchColor: () => flag("LOOK_MATCH_COLOR") ?? false,
  /** Default shortest B-roll shot in ms (BROLL_MIN_CLIP_MS); unset = only sub-400 ms flashes are merged. */
  brollMinClipMs: () => clampNumber(process.env.BROLL_MIN_CLIP_MS, 400, 10000),
};

function flag(name: string): boolean | undefined {
  const v = process.env[name]?.trim();
  if (!v) return undefined;
  return /^(1|true|yes|on)$/i.test(v);
}
function clampNumber(raw: string | undefined, min: number, max: number): number | undefined {
  if (!raw?.trim()) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`Not a number: ${raw}`);
  return Math.max(min, Math.min(max, n));
}


export { HEYGEN_ENGINES, HEYGEN_ENGINE_PREFERENCES, type HeyGenEngine, type HeyGenEnginePreference } from "@ai-ads/core";
