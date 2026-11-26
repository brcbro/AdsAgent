import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { adDir, ensureDir } from "@ai-ads/core";
import { loadReusableNarration, narrationRequest, synthesize, ttsPathFor, type TtsResult } from "./elevenlabs.js";
import { loadMetadata, runProduce, saveMetadata } from "./produce.js";
import { prepareVoicePreviewSource } from "./voice-preview-source.js";

export { voiceMatchesRequest } from "./elevenlabs.js";

export async function ensureNarration(id: string, sourceId?: string): Promise<TtsResult> {
  const meta = loadMetadata(id);
  if (!meta) throw new Error(`Missing project ${id}`);
  const dir = ensureDir(adDir(id));
  const audioPath = path.join(dir, "main.mp3");
  const request = narrationRequest(meta.scriptDe);
  let reused = false;
  let savedTts: TtsResult | undefined;
  // Never reuse narration after the text, voice, model, or language changes.
  for (const cacheId of [id, sourceId].filter(Boolean) as string[]) {
    const sourceAudio = path.join(adDir(cacheId), "main.mp3");
    const cached = loadReusableNarration(sourceAudio, request);
    if (!cached) continue;
    if (cacheId !== id) {
      fs.copyFileSync(sourceAudio, audioPath);
      fs.copyFileSync(ttsPathFor(sourceAudio), ttsPathFor(audioPath));
    }
    reused = true;
    savedTts = cached;
    break;
  }
  meta.status = "generating";
  saveMetadata(meta);
  console.log(`[${id}] ${reused ? "Reusing matching German narration" : "Generating ElevenLabs German narration"}`);
  if (!reused) {
    const marker = path.join(dir, "voice-attempt.json");
    if (fs.existsSync(marker)) throw new Error("Interrupted voice request: no complete audio checkpoint. Review and explicitly retry; another request may use ElevenLabs credits.");
    fs.writeFileSync(marker, JSON.stringify({ startedAt: new Date().toISOString(), ...request }));
    savedTts = await synthesize(meta.scriptDe, audioPath);
    fs.unlinkSync(marker);
  }
  return savedTts!;
}

export async function runLocalPreview(id: string, sourceId?: string, onStage?: (stage: "voice" | "render") => void): Promise<void> {
  const meta = loadMetadata(id);
  if (!meta) throw new Error(`Missing project ${id}`);
  if (meta.avatar.heygenAvatarId) throw new Error("Local preview must not contain a HeyGen avatar");
  onStage?.("voice");
  await ensureNarration(id, sourceId);
  const audioPath = path.join(adDir(id), "main.mp3");
  await prepareVoicePreviewSource(meta, audioPath);
  // The local source exists before produce runs; missing sources fail closed.
  onStage?.("render");
  // Projects made before hook timing existed cut to B-roll at a fixed 3 s, often mid-hook.
  if (!meta.avatarUntil) { meta.avatarUntil = "hook"; saveMetadata(meta); }
  await runProduce(meta, { skipHeygen: true, elevenLabs: true, renderer: "ffmpeg", semanticBroll: true, factory: false, shuffleBroll: false });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const id = process.argv[2];
  runLocalPreview(id, process.argv[3]).catch(err => {
    const meta = id ? loadMetadata(id) : null;
    if (meta) {
      meta.status = "error";
      meta.error = err instanceof Error ? err.message : String(err);
      meta.updatedAt = new Date().toISOString();
      saveMetadata(meta);
    }
    console.error(err);
    process.exitCode = 1;
  });
}
