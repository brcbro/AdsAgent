import { voiceKey, type ProjectMetadata, type WordTimestamp } from "@ai-ads/core";
import { assertScriptCompliant } from "./compliance.js";

/**
 * The hand-corrected caption words, or undefined when there are none or they were made for another voice.
 * Captions are part of the ad, so they pass the same claim check as the script.
 */
export function correctedCaptions(meta: Pick<ProjectMetadata, "captionText">, voiceWords?: WordTimestamp[]): WordTimestamp[] | undefined {
  const text = meta.captionText;
  if (!text || (voiceWords && text.voice !== voiceKey(voiceWords))) return undefined;
  try { assertScriptCompliant(text.words.map((w) => w.word).join(" ")); } catch (err) {
    throw new Error(`Caption text: ${(err as Error).message.replace(/^Script blocked/, "blocked")}`);
  }
  return text.words;
}
