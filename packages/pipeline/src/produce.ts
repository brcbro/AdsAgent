import fs from "node:fs";
import path from "node:path";
import {
  type Beat,
  Segment,
  WordTimestamp,
  ProjectMetadata,
  REPO_ROOT,
  ADS_DIR,
  agentClipPath,
  overlayFrame,
  savedSourceClip,
  voiceoverClipPath,
  isVoiceoverFormat,
  strategyText,
  adDir,
  ensureDir,
  estimateDurationMs,
  SESSION_VIDEO_DIR,
  VIDEO_SESSION,
  projectMetadataPath,
} from "@ai-ads/core";
import { generateAvatarClip } from "./heygen.js";
import { publishToVideoFolder } from "./publish.js";
import { listRenderVersions, saveRenderVersion, settingsSnapshot } from "./versions.js";
import { loadReusableNarration, narrationRequest, synthesize } from "./elevenlabs.js";
import { ffmpegTimeoutMs, probeMediaDurationMs, runMedia } from "./media-exec.js";
import { getAvatarLook, getVoice, resolveLook, type HeyGenAvatar } from "./heygen.js";
import { config } from "./config.js";
import { hookEnd, parseSilenceDetect, proportionalWords, validHookText, wordsFromSrt, type Pause } from "./timing.js";
import { resolveFfmpegBin } from "./ffmpeg-render.js";
import { assertScriptCompliant } from "./compliance.js";
import { avatarAllowed } from "./avatar-catalog.js";
import { planBeatsForAd } from "./beat-plan.js";
import { editedBeats } from "./edited-cuts.js";
import { correctedCaptions } from "./caption-text.js";
import { checkOverlays } from "./overlay-image.js";
import { importedBeats, importedWords, sceneTimes, shotsFromScenes } from "./import-video.js";
import { joinPieces, pieceStarts } from "./sequence.js";
import { renderAd, applyOutputSpeed } from "./render-ad.js";

export type ProduceOptions = {
  /** Reuse a saved avatar clip instead of calling HeyGen. */
  skipHeygen: boolean;
  /** ElevenLabs voice + HeyGen lip-sync (default). False = HeyGen generates the voice. */
  elevenLabs: boolean;
  renderer: "remotion" | "ffmpeg";
  /** Factory mode: uppercase captions and semantic B-roll. */
  factory: boolean;
  semanticBroll: boolean;
  shuffleBroll: boolean;
};

/** Maps the legacy CLI flags onto options. Used when no options are passed. */
export function produceOptionsFromArgv(argv: string[] = process.argv): ProduceOptions {
  const has = (flag: string) => argv.includes(flag);
  const factory = has("--factory");
  return {
    skipHeygen: has("--skip-heygen"),
    elevenLabs: !has("--heygen-voice"),
    renderer: has("--renderer=ffmpeg") ? "ffmpeg" : "remotion",
    factory,
    semanticBroll: has("--semantic-broll") || factory,
    shuffleBroll: has("--shuffle-broll"),
  };
}

function inferGender(name?: string): "male" | "female" {
  const n = (name ?? "").toLowerCase();
  if (/annie|anna|sara|julia|female|frau|woman|girl/.test(n)) return "female";
  if (/bojan|brandon|artur|josh|male|mann|man|denis|dennis|adrian/.test(n)) return "male";
  return "female";
}

const probeDurationMs = probeMediaDurationMs;

/**
 * The cuts of an earlier render, reused so that re-rendering captions or music leaves the B-roll alone.
 * They are planned again when anything they depend on changed: the script, the hook, the voice's length, the cut
 * lengths, the format, the pinned or excluded clips, the strategy, or a clip that is no longer on disk.
 */
export function readSavedBeats(beatsPath: string, meta: ProjectMetadata, durationMs: number | undefined, semantic: boolean): Beat[] | undefined {
  if (!fs.existsSync(beatsPath)) return undefined;
  const replan = (why: string) => { console.log(`[${meta.id}] ${why} since the last render: planning the cuts again`); return undefined; };
  try {
    const saved = JSON.parse(fs.readFileSync(beatsPath, "utf-8")) as { beats?: Beat[]; scriptDe?: string; hookDe?: string; cut?: object; plan?: object };
    if (!Array.isArray(saved.beats) || !saved.beats.length) return undefined;
    if (saved.scriptDe !== undefined && (saved.scriptDe !== meta.scriptDe || (saved.hookDe ?? "") !== (meta.hookDe ?? ""))) {
      return replan("Script or hook changed");
    }
    // Files from before cut settings were recorded count as "no settings".
    if (JSON.stringify(saved.cut ?? {}) !== JSON.stringify(cutSettings(meta))) return replan("Cut length changed");
    // New narration or a new presenter clip moves every word.
    if (durationMs !== undefined && Math.abs(saved.beats[saved.beats.length - 1].endMs - durationMs) > 100) return replan("Voice changed");
    if (saved.beats.some((b) => b.clipPath && !fs.existsSync(b.clipPath))) return replan("A B-roll clip was moved or removed");
    const now = JSON.stringify(planSettings(meta, semantic));
    if (saved.plan) return JSON.stringify(saved.plan) === now ? saved.beats : replan("B-roll settings changed");
    // Cuts saved before the plan was recorded: the newest version holds the settings they were made with.
    const last = listRenderVersions(meta.id, path.dirname(beatsPath))[0]?.settings;
    if (last) {
      const before = planSettings({ ...last, fastCuts: meta.fastCuts }, saved.beats.some((b) => !!b.query));
      return JSON.stringify(before) === now ? saved.beats : replan("B-roll settings changed");
    }
    return semantic ? undefined : saved.beats;
  } catch { return undefined; }
}

/** What the cuts depend on besides the script and the cut lengths; recorded with them in beats.json. */
export function planSettings(
  meta: Partial<Pick<ProjectMetadata, "introMs" | "avatarUntil" | "fullAvatar" | "fastCuts" | "videoFormat" | "brollPinned" | "brollExcluded" | "creativeStrategy">>,
  semantic: boolean,
) {
  const voiceover = isVoiceoverFormat(meta);
  return {
    semantic,
    voiceover,
    intro: voiceover ? null : [meta.avatarUntil ?? "custom", meta.introMs ?? null, !!meta.fullAvatar, !!meta.fastCuts],
    pinned: meta.brollPinned ?? [],
    excluded: [...(meta.brollExcluded ?? [])].sort(),
    strategy: [strategyText(meta.creativeStrategy), [...(meta.creativeStrategy?.brollCategories ?? [])].sort()],
  };
}

/** The settings the B-roll cut points depend on, recorded with them in beats.json. */
export function cutSettings(meta: Pick<ProjectMetadata, "brollCutMs" | "brollMinClipMs">): { cutMs?: number; minMs?: number } {
  const minMs = meta.brollMinClipMs ?? config.brollMinClipMs();
  return { ...(meta.brollCutMs !== undefined ? { cutMs: meta.brollCutMs } : {}), ...(minMs !== undefined ? { minMs } : {}) };
}

/** Engine, blinking and motion for this project's HeyGen render (unset fields follow .env). */
export function avatarRenderOptions(meta: Pick<ProjectMetadata, "avatar">) {
  return { engine: meta.avatar.engine, moreBlinking: meta.avatar.moreBlinking, motionPreset: meta.avatar.motionPreset };
}

/** Image finishing for this project (unset fields follow LOOK_GRAIN / LOOK_MATCH_COLOR). */
export function finishSettings(meta: Pick<ProjectMetadata, "finish">): { grain: number; matchColor: boolean } {
  return { grain: meta.finish?.grain ?? config.lookGrain(), matchColor: meta.finish?.matchColor ?? config.lookMatchColor() };
}

/** Real pauses in the voice track, used to hand over from the hook to B-roll between sentences. */
async function detectPauses(file: string): Promise<Pause[]> {
  try {
    const { stderr } = await runMedia(resolveFfmpegBin(), [
      "-hide_banner", "-nostats", "-i", file, "-vn", "-af", "silencedetect=noise=-35dB:d=0.15", "-f", "null", "-",
    ], { maxBuffer: 16 * 1024 * 1024, timeoutMs: ffmpegTimeoutMs() });
    return parseSilenceDetect(stderr);
  } catch {
    return []; // Falls back to the word timings.
  }
}

export async function runProduce(
  meta: ProjectMetadata,
  options: ProduceOptions = produceOptionsFromArgv(),
): Promise<ProjectMetadata> {
  // Claims are checked before anything is generated or paid for.
  // An imported video's script is a transcript of what it already says; only text added here is checked.
  if (!meta.imported) assertScriptCompliant(meta.scriptDe);
  if (meta.imported && !options.skipHeygen) throw new Error("This is an imported video: it has no presenter or voice to create. Use Update video.");
  checkOverlays(meta);

  const dir = ensureDir(adDir(meta.id));
  const { skipHeygen } = options;
  const voiceover = isVoiceoverFormat(meta);

  meta.status = "generating";
  meta.updatedAt = new Date().toISOString();
  saveMetadata(meta);

  const seg: Segment = {
    id: "main",
    role: "body",
    scriptDe: meta.scriptDe,
    estimatedMs: estimateDurationMs(meta.scriptDe),
    beats: [],
  };

  const adAvatarPath = path.join(dir, "main.mp4");
  const agentAvatarPath = agentClipPath(meta.id);
  let avatarPath = agentAvatarPath;

  if (meta.imported) {
    avatarPath = adAvatarPath;
    const joined = await joinPieces(meta, (msg) => console.log(`[${meta.id}] ${msg}`));
    if (!fs.existsSync(avatarPath)) throw new Error("The imported video file is missing.");
    console.log(`[${meta.id}] Reusing saved source clip (imported video)`);
    seg.durationMs = await probeDurationMs(avatarPath);
    // New footage has new shots: found again, and every joint between two pieces is a cut too.
    if (joined || !fs.existsSync(path.join(dir, "beats.json"))) {
      const scenes = [...await sceneTimes(avatarPath, seg.durationMs), ...pieceStarts(meta.sequence).slice(1)];
      fs.writeFileSync(path.join(dir, "beats.json"), JSON.stringify({ introMs: 0, imported: true, beats: shotsFromScenes(scenes, seg.durationMs) }, null, 2));
    }
    seg.words = importedWords(meta.id);
  } else if (skipHeygen) {
    const savedClip = savedSourceClip(meta.id, meta.videoFormat);
    if (!savedClip) throw new Error(voiceover ? "No saved voiceover. Create the video first." : "No saved source clip. Create an avatar video first.");
    avatarPath = savedClip;
    const fromVoiceover = avatarPath === voiceoverClipPath(meta.id);
    const source = fromVoiceover ? "voiceover" : avatarPath === agentAvatarPath ? "agent" : "ads";
    console.log(`[${meta.id}] Reusing saved source clip (${source})`);
    seg.durationMs = await probeDurationMs(avatarPath);
    const propsPath = path.join(dir, "out", "render.props.json");
    let savedWords: WordTimestamp[] | undefined;
    if (fs.existsSync(propsPath)) {
      try {
        // The words as spoken; `words` holds the corrected captions when there are any.
        const saved = JSON.parse(fs.readFileSync(propsPath, "utf-8")).segments?.[0];
        savedWords = saved?.voiceWords ?? saved?.words;
      } catch {
        savedWords = undefined;
      }
    }
    seg.words = savedWords ?? proportionalWords(meta.scriptDe, seg.durationMs);
    const ttsPath = path.join(dir, "main.tts.json");
    if (fs.existsSync(ttsPath)) {
      const tts = JSON.parse(fs.readFileSync(ttsPath, "utf8"));
      if (tts.scriptDe === meta.scriptDe && Array.isArray(tts.words) && tts.words.length) seg.words = tts.words;
    }
    // A HeyGen-voiced clip newer than any ElevenLabs narration carries its own timings (not when the
    // source is the ElevenLabs voiceover itself).
    const heygenWordsFile = heygenWordsPath(meta.id);
    if (!fromVoiceover && fs.existsSync(heygenWordsFile) && (!fs.existsSync(ttsPath) || fs.statSync(heygenWordsFile).mtimeMs >= fs.statSync(ttsPath).mtimeMs)) {
      const saved = JSON.parse(fs.readFileSync(heygenWordsFile, "utf8"));
      if (saved.scriptDe === meta.scriptDe && Array.isArray(saved.words) && saved.words.length) seg.words = saved.words;
    }
  } else if (voiceover) {
    // "B-roll + voiceover": ElevenLabs narration, no presenter and no HeyGen call.
    const audioPath = path.join(dir, "main.mp3");
    const voiceId = meta.avatar.elevenLabsVoiceId;
    const cached = loadReusableNarration(audioPath, narrationRequest(meta.scriptDe, voiceId));
    if (cached) console.log(`[${meta.id}] Reusing matching ElevenLabs narration (main.mp3)`);
    else console.log(`[${meta.id}] ElevenLabs ${config.elevenLabsModel()} voiceover (voice ${voiceId || config.elevenLabsVoiceId()})...`);
    const tts = cached ?? await synthesize(meta.scriptDe, audioPath, voiceId);
    seg.words = tts.words;
    seg.audioPath = audioPath;
    avatarPath = await buildVoiceoverSource(meta, audioPath);
    seg.durationMs = await probeDurationMs(avatarPath);
    console.log(`[${meta.id}] Voiceover ${(seg.durationMs / 1000).toFixed(1)}s, B-roll throughout`);
  } else {
    if (!avatarAllowed(meta.avatar.heygenAvatarId, meta.avatar.ownership)) {
      throw new Error(`Presenter ${meta.avatar.name ?? meta.avatar.heygenAvatarId} is not on the approved shortlist. Choose one of the shortlisted presenters.`);
    }
    // Catch stale avatar selections before buying narration.
    const look = await getAvatarLook(meta.avatar.heygenAvatarId || config.heygenAvatarId());
    await useAvatarVoice(meta, look);
    const gender = meta.avatar.gender ?? inferGender(meta.avatar.name);
    // Square and 4:5 videos crop the portrait clip.
    const portrait = meta.aspectRatio !== "16:9";
    const heygenT0 = Date.now();
    ensureDir(path.dirname(agentAvatarPath));

    // The project's choice wins over the command line (the dashboard always passes --heygen-voice).
    const elevenLabs = meta.avatar.voiceSource ? meta.avatar.voiceSource === "elevenlabs" : options.elevenLabs;
    if (elevenLabs) {
      const audioPath = path.join(dir, "main.mp3");
      const voiceId = meta.avatar.elevenLabsVoiceId;
      // A rerun (HeyGen poll timeout, render crash) keeps the exact same audio: no second TTS purchase, and
      // HeyGen's checkpoint, keyed on these audio bytes, resumes or reuses the avatar video instead of buying another.
      const cached = loadReusableNarration(audioPath, narrationRequest(meta.scriptDe, voiceId));
      if (cached) console.log(`[${meta.id}] Reusing matching ElevenLabs narration (main.mp3)`);
      else console.log(`[${meta.id}] ElevenLabs ${config.elevenLabsModel()} TTS (voice ${voiceId || config.elevenLabsVoiceId()})...`);
      const tts = cached ?? await synthesize(meta.scriptDe, audioPath, voiceId);
      seg.words = tts.words;
      seg.audioPath = audioPath;
      console.log(
        `[${meta.id}] HeyGen lip-sync (${tts.timestampSource} timestamps, ${(tts.durationMs / 1000).toFixed(1)}s audio)...`,
      );
      const { durationMs, engine } = await generateAvatarClip(audioPath, agentAvatarPath, {
        avatarId: meta.avatar.heygenAvatarId,
        portrait,
        ...avatarRenderOptions(meta),
        onStatus: (s) => process.stdout.write(`\r[${meta.id}] HeyGen: ${s}        `),
      });
      console.log();
      seg.durationMs = durationMs;
      console.log(
        `[${meta.id}] Avatar ${(durationMs / 1000).toFixed(1)}s, engine ${engine ?? "unknown"} (HeyGen ${((Date.now() - heygenT0) / 1000 / 60).toFixed(1)} min)`,
      );
    } else {
      const voice = meta.avatar.voiceName ? `voice "${meta.avatar.voiceName}"` : meta.avatar.voiceId ? `voice ${meta.avatar.voiceId}` : `default ${gender} voice`;
      console.log(`[${meta.id}] HeyGen avatar ${meta.avatar.heygenAvatarId} with ${voice} (${portrait ? "9:16" : "16:9"})...`);
      const { durationMs, subtitlesPath, engine } = await generateAvatarClip(meta.scriptDe, agentAvatarPath, {
        avatarId: meta.avatar.heygenAvatarId,
        gender,
        voiceId: meta.avatar.voiceId,
        voiceModel: config.heygenVoiceModel(),
        portrait,
        ...avatarRenderOptions(meta),
        onStatus: (s) => process.stdout.write(`\r[${meta.id}] HeyGen: ${s}        `),
      });
      console.log();
      seg.durationMs = durationMs;
      seg.words = saveHeygenWords(meta, durationMs, subtitlesPath);
      console.log(
        `[${meta.id}] Avatar ${(durationMs / 1000).toFixed(1)}s, engine ${engine ?? "unknown"} (HeyGen ${((Date.now() - heygenT0) / 1000 / 60).toFixed(1)} min)`,
      );
    }
    fs.copyFileSync(agentAvatarPath, adAvatarPath);
  }
  seg.avatarPath = avatarPath;

  // Hand-edited cuts win. beats.json keeps the automatic plan, so "Reset to automatic" can go back to it.
  const edited = editedBeats(meta, seg.durationMs);
  if (meta.edit && !edited) {
    console.log(`[${meta.id}] The edited cuts no longer fit the voice or format: planning the cuts again`);
    delete meta.edit;
  }
  const captionWords = correctedCaptions(meta, seg.words);
  if (meta.captionText && !captionWords) {
    console.log(`[${meta.id}] The corrected captions belong to an earlier voice: using the new voice's words`);
    delete meta.captionText;
  }
  const beatsPath = path.join(dir, "beats.json");
  const savedBeats = !edited && meta.imported ? importedBeats(meta.id, seg.durationMs!) : !edited && skipHeygen && !options.shuffleBroll ? readSavedBeats(beatsPath, meta, seg.durationMs, options.semanticBroll) : undefined;
  if (edited) {
    console.log(`[${meta.id}] Using the ${edited.length} edited cuts`);
    seg.beats = edited;
  } else if (savedBeats) {
    console.log(`[${meta.id}] Keeping the B-roll cuts of the last render`);
    seg.beats = savedBeats;
  } else {
    let introMs = meta.introMs;
    if (!voiceover && meta.avatarUntil === "hook") {
      const end = hookEnd(
        seg.words, seg.durationMs ?? seg.estimatedMs ?? 30000, meta.introMs,
        await detectPauses(avatarPath), validHookText(meta.scriptDe, meta.hookDe),
      );
      introMs = end.ms;
      console.log(`[${meta.id}] Presenter on screen for the hook: ${(end.ms / 1000).toFixed(1)}s (${end.from}${end.snapped ? ", cut in the pause after it" : end.from === "fixed length" ? "" : ", from word timings"}), then B-roll`);
    }
    seg.beats = planBeatsForAd(seg, introMs, meta.id, {
      fullAvatar: meta.fullAvatar,
      brollCutMs: meta.brollCutMs,
      minClipMs: cutSettings(meta).minMs,
      cut: cutSettings(meta),
      plan: planSettings(meta, options.semanticBroll),
      fastCuts: meta.fastCuts,
      semantic: options.semanticBroll,
      pinned: meta.brollPinned,
      excluded: meta.brollExcluded,
      hookDe: meta.hookDe,
      noPresenter: voiceover,
      // Hook variants and their original share one seed, so the body gets the same B-roll in each.
      seed: meta.variantOf ?? (meta.hookVariants?.some((h) => h.trim()) ? meta.id : undefined),
      strategy: { text: strategyText(meta.creativeStrategy), categories: meta.creativeStrategy?.brollCategories },
    });
  }

  meta.status = "rendering";
  // A hook variant plays the music from the same point as its original (rendered first in the same run).
  if (meta.variantOf && meta.music?.enabled !== false && meta.music?.startOffsetMs === undefined) {
    const original = loadMetadata(meta.variantOf);
    const start = original?.music?.file === meta.music?.file ? original?.music?.startOffsetMs : undefined;
    if (start !== undefined && meta.music) meta.music = { ...meta.music, startOffsetMs: start };
  }
  saveMetadata(meta);

  const renderer = options.renderer;
  const renderT0 = Date.now();
  // The voiceover source is the only voice: never render it muted.
  let renderPath = await renderAd(voiceover ? { ...meta, muteAvatar: false } : meta, seg, renderer, {
    skipHeygen,
    factory: options.factory,
    captionWords,
    save: saveMetadata,
    finish: finishSettings(meta),
  });
  const renderSec = (Date.now() - renderT0) / 1000;
  console.log(
    `[${meta.id}] ${renderer} done (${renderSec >= 60 ? `${(renderSec / 60).toFixed(1)} min` : `${renderSec.toFixed(1)}s`})`,
  );

  const speed = meta.outputSpeed ?? 1;
  if (speed > 1.001 || speed < 0.999) {
    renderPath = await applyOutputSpeed(renderPath, speed);
    console.log(`[${meta.id}] Final export ${speed}× speed (avatar + music + B-roll)`);
  }
  const finalPath = path.join(path.dirname(renderPath), "final.mp4");
  fs.renameSync(renderPath, finalPath);
  const out = publishToVideoFolder(meta.id, finalPath);
  meta.outputFile = finalPath;
  meta.status = "done";
  meta.updatedAt = new Date().toISOString();
  // A new render needs a new approval (see isApproved).
  meta.renderedAt = meta.updatedAt;
  meta.renderedWith = settingsSnapshot(meta);
  saveMetadata(meta);

  // History is a convenience: a failed copy must not fail an otherwise finished render.
  try {
    saveRenderVersion(meta, finalPath);
  } catch (err) {
    console.warn(`[${meta.id}] Could not save render version: ${(err as Error).message}`);
  }
  console.log(`[${meta.id}] Done → ${path.relative(REPO_ROOT, out)}`);
  return meta;
}

/** A black picture carrying the narration: the voiceover video's source, reused by Update video. */
async function buildVoiceoverSource(meta: ProjectMetadata, audioPath: string): Promise<string> {
  const out = voiceoverClipPath(meta.id);
  const { width, height } = overlayFrame(meta.aspectRatio);
  const audioMs = await probeDurationMs(audioPath);
  const pending = `${out}.pending.mp4`;
  await runMedia(resolveFfmpegBin(), [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `color=c=black:s=${width}x${height}:r=30:d=${(audioMs / 1000).toFixed(3)}`,
    "-i", audioPath,
    "-map", "0:v", "-map", "1:a", "-shortest",
    "-c:v", "libx264", "-preset", "ultrafast", "-tune", "stillimage", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "192k", pending,
  ], { timeoutMs: ffmpegTimeoutMs(audioMs) });
  fs.renameSync(pending, out);
  return out;
}

/** No voice chosen: use the avatar's own HeyGen voice (shared by all its looks) and record its name. */
export async function useAvatarVoice(meta: ProjectMetadata, look: HeyGenAvatar): Promise<void> {
  if (meta.avatar.voiceId || !look.default_voice_id) return;
  meta.avatar.voiceId = look.default_voice_id;
  try { meta.avatar.voiceName = (await getVoice(look.default_voice_id)).name; } catch { meta.avatar.voiceName = undefined; }
  saveMetadata(meta);
}

export function heygenWordsPath(id: string): string {
  return path.join(adDir(id), "heygen-words.json");
}

/** Caption timings for a HeyGen-voiced clip: from HeyGen's SRT when available, otherwise estimated. */
export function saveHeygenWords(meta: ProjectMetadata, durationMs: number, subtitlesPath?: string): WordTimestamp[] {
  let words: WordTimestamp[] = [];
  let source: "srt" | "estimated" = "estimated";
  if (subtitlesPath && fs.existsSync(subtitlesPath)) {
    words = wordsFromSrt(fs.readFileSync(subtitlesPath, "utf8"), durationMs);
    if (words.length) source = "srt";
  }
  if (!words.length) words = proportionalWords(meta.scriptDe, durationMs);
  ensureDir(adDir(meta.id));
  fs.writeFileSync(heygenWordsPath(meta.id), JSON.stringify({ scriptDe: meta.scriptDe, voiceId: meta.avatar.voiceId, voiceModel: config.heygenVoiceModel(),
    avatarId: meta.avatar.heygenAvatarId, aspectRatio: meta.aspectRatio !== "16:9" ? "9:16" : "16:9",
    look: resolveLook(avatarRenderOptions(meta)).key, source, words }, null, 2));
  console.log(`[${meta.id}] Caption timings: ${source === "srt" ? "HeyGen subtitles" : "estimated from clip length"}`);
  return words;
}

export function metadataPath(id: string): string {
  return projectMetadataPath(id);
}

export function loadMetadata(id: string): ProjectMetadata | null {
  const p = metadataPath(id);
  if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf-8"));
  return null;
}

export function saveMetadata(meta: ProjectMetadata): void {
  ensureDir(adDir(meta.id));
  const target = metadataPath(meta.id);
  const pending = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(pending, JSON.stringify(meta, null, 2));
  fs.renameSync(pending, target);
}

export function listProjects(): string[] {
  const ids = new Set<string>();
  const skip = new Set(["_debug", "previews", VIDEO_SESSION]);

  if (fs.existsSync(ADS_DIR)) {
    for (const d of fs.readdirSync(ADS_DIR)) {
      if (skip.has(d)) continue;
      if (fs.existsSync(projectMetadataPath(d))) ids.add(d);
    }
  }
  if (fs.existsSync(SESSION_VIDEO_DIR)) {
    for (const f of fs.readdirSync(SESSION_VIDEO_DIR)) {
      if (!f.endsWith(".mp4")) continue;
      const id = f.replace(/\.mp4$/, "");
      if (!skip.has(id) && !id.includes("/")) ids.add(id);
    }
  }
  return [...ids].sort();
}
