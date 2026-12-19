import fs from "node:fs";
import path from "node:path";
import { adDir, agentClipPath, type ProjectMetadata } from "@ai-ads/core";
import { generateAvatarClip, getAvatarLook, resolveLook } from "./heygen.js";
import { avatarRenderOptions, loadMetadata, runProduce, saveHeygenWords, saveMetadata, useAvatarVoice } from "./produce.js";
import { config } from "./config.js";
import { assertScriptCompliant } from "./compliance.js";
import { avatarAllowed } from "./avatar-catalog.js";

/**
 * Agent production: HeyGen generates the presenter and the audio (its ElevenLabs V4 engine, the avatar's own voice),
 * then B-roll, captions and music are rendered on top. No direct ElevenLabs API call is made.
 */
export async function runAvatarPreview(id: string, onStage: (stage: "voice" | "avatar" | "render", detail?: string) => void): Promise<void> {
  const meta = loadMetadata(id);
  if (!meta?.avatar.heygenAvatarId) throw new Error("Select a HeyGen presenter before production");
  if (!avatarAllowed(meta.avatar.heygenAvatarId, meta.avatar.ownership)) {
    throw new Error(`Presenter ${meta.avatar.name ?? meta.avatar.heygenAvatarId} is not on the approved shortlist. Choose a shortlisted presenter.`);
  }
  assertScriptCompliant(meta.scriptDe);
  // Validate the live look before spending HeyGen credits.
  const look = await getAvatarLook(meta.avatar.heygenAvatarId);
  meta.avatar.name = look.avatar_name;
  meta.avatar.previewImageUrl = look.preview_image_url;
  saveMetadata(meta);
  await useAvatarVoice(meta, look);
  const source = agentClipPath(id);
  const wordsFile = path.join(adDir(id), "heygen-words.json");
  const savedWords = fs.existsSync(wordsFile) ? JSON.parse(fs.readFileSync(wordsFile, "utf8")) : undefined;
  // A completed clip for this exact script, voice, voice model, presenter and format is reused. Interrupted HeyGen requests resume from their own checkpoint.
  const reusable = fs.existsSync(source) && savedWords?.scriptDe === meta.scriptDe && savedWords?.voiceId === meta.avatar.voiceId
    && savedWords?.voiceModel === config.heygenVoiceModel() && sameAvatarClip(clipIdentity(savedWords, `${source}.heygen.json`), meta)
    // Engine, blinking and motion: clips from before these settings carry none, which means Avatar IV, no extras.
    && JSON.stringify(savedWords?.look ?? {}) === JSON.stringify(resolveLook(avatarRenderOptions(meta)).key);
  if (!reusable) {
    onStage("avatar", `Submitting or resuming HeyGen v3 presenter${meta.avatar.voiceName ? ` with voice "${meta.avatar.voiceName}"` : ""} (ElevenLabs ${config.heygenVoiceModel()})`);
    let previous = "";
    const { durationMs, subtitlesPath } = await generateAvatarClip(meta.scriptDe, source, {
      avatarId: meta.avatar.heygenAvatarId, voiceId: meta.avatar.voiceId, gender: meta.avatar.gender,
      voiceModel: config.heygenVoiceModel(),
      portrait: meta.aspectRatio !== "16:9",
      ...avatarRenderOptions(meta),
      onStatus: status => { if (status !== previous) { previous = status; onStage("avatar", `HeyGen: ${status}`); } },
    });
    saveHeygenWords(meta, durationMs, subtitlesPath);
  }
  fs.copyFileSync(source, path.join(adDir(id), "main.mp4"));
  onStage("render");
  if (!meta.avatarUntil) { meta.avatarUntil = "hook"; saveMetadata(meta); }
  await runProduce(meta, { skipHeygen: true, elevenLabs: false, renderer: "ffmpeg", semanticBroll: true, factory: false, shuffleBroll: false });
}

type ClipIdentity = { avatarId?: string; aspectRatio?: string };

/** Presenter and format of a saved clip: from heygen-words.json, or for older files from the HeyGen checkpoint's request body. */
export function clipIdentity(savedWords: ClipIdentity | undefined, checkpointPath: string): ClipIdentity {
  if (savedWords?.avatarId || savedWords?.aspectRatio) return { avatarId: savedWords.avatarId, aspectRatio: savedWords.aspectRatio };
  try {
    const body = JSON.parse(fs.readFileSync(checkpointPath, "utf8")).body as { avatar_id?: string; aspect_ratio?: string } | undefined;
    return { avatarId: body?.avatar_id, aspectRatio: body?.aspect_ratio };
  } catch { return {}; }
}

/** False when the saved clip shows another presenter or another format; unknown fields (very old clips) are not held against it. */
export function sameAvatarClip(saved: ClipIdentity, meta: Pick<ProjectMetadata, "aspectRatio" | "avatar">): boolean {
  const aspect = meta.aspectRatio !== "16:9" ? "9:16" : "16:9";
  return (!saved.avatarId || saved.avatarId === meta.avatar.heygenAvatarId) && (!saved.aspectRatio || saved.aspectRatio === aspect);
}
