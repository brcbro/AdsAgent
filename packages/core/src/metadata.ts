import { z } from "zod";
import { CutEdit } from "./cuts.js";
import { ASPECTS } from "./overlayModel.js";
import { Overlay } from "./overlays.js";
import { WordTimestamp } from "./schema.js";

export const MusicConfig = z.object({
  enabled: z.boolean().default(true),
  file: z.string().default("data/music/funk-bed.mp3"),
  volume: z.number().min(0).max(1).default(0.2),
  startOffsetMs: z.number().optional(),
  youtubeUrl: z.string().optional(),
  title: z.string().optional(),
  /** Lower the music while the voice speaks (ffmpeg renderer). Unset means on; set false to disable. */
  duck: z.boolean().optional(),
});
export type MusicConfig = z.infer<typeof MusicConfig>;

export const CaptionConfig = z.object({
  presetId: z.string().default("meta-clean"),
  fontSize: z.number().optional(),
  color: z.string().optional(),
  bottomPercent: z.number().optional(),
  /** Set to "none" to disable caption background pill. */
  background: z.string().optional(),
});
export type CaptionConfig = z.infer<typeof CaptionConfig>;

/** HeyGen avatar engines, newest first: the order "auto" tries them in. */
export const HEYGEN_ENGINES = ["avatar_v", "heygen-avatar-6", "avatar_iv", "avatar_iii"] as const;
export type HeyGenEngine = typeof HEYGEN_ENGINES[number];
export const HEYGEN_ENGINE_PREFERENCES = ["auto", ...HEYGEN_ENGINES] as const;
export type HeyGenEnginePreference = typeof HEYGEN_ENGINE_PREFERENCES[number];
/** Engines that take a motion prompt for any look (Avatar IV takes one only for photo avatars). */
export const MOTION_PROMPT_ENGINES: readonly string[] = ["avatar_v", "heygen-avatar-6"];

/**
 * Gesture and expression presets (HeyGen motion prompts, Avatar V and Avatar 6). One calm base: custom motion
 * runs about 10 s and then holds or loops, so a busy prompt shows as a repeating gesture.
 */
export const MOTION_PRESETS = [
  { id: "calm", label: "Calm & natural",
    prompt: "relaxed posture, subtle hand movement, friendly smile, looks into the camera", expressiveness: "less" },
  { id: "friendly", label: "Friendly explainer",
    prompt: "natural conversational hand gestures at chest height, warm smile, slight head nods, looks into the camera", expressiveness: "default" },
  { id: "emphatic", label: "Light emphasis",
    prompt: "calm open-palm gesture on key words, raised eyebrows, engaged expression, looks into the camera", expressiveness: "default" },
] as const;
export type MotionPresetId = typeof MOTION_PRESETS[number]["id"];
export function motionPreset(id: string | undefined) {
  return MOTION_PRESETS.find((p) => p.id === id);
}

export const AvatarConfig = z.object({
  heygenAvatarId: z.string(),
  name: z.string().optional(),
  previewImageUrl: z.string().optional(),
  gender: z.enum(["male", "female"]).optional(),
  /** "private" = one of the user's own HeyGen avatars, "public" = the HeyGen library. */
  ownership: z.enum(["public", "private"]).optional(),
  /** HeyGen voice that speaks the whole script (own or HeyGen library voice). */
  voiceId: z.string().optional(),
  voiceName: z.string().optional(),
  /** Engine for this project; unset follows HEYGEN_ENGINE. */
  engine: z.enum(HEYGEN_ENGINE_PREFERENCES).optional(),
  /** Avatar V blinking; unset follows HEYGEN_MORE_BLINKING. */
  moreBlinking: z.boolean().optional(),
  /** Motion preset id, or "none". Unset follows HEYGEN_MOTION_PRESET (none by default). */
  motionPreset: z.string().optional(),
  /**
   * Who voices the avatar video. "heygen" (default in the editor): HeyGen speaks the script with `voiceId`.
   * "elevenlabs": ElevenLabs speaks it (with `elevenLabsVoiceId`, or ELEVENLABS_VOICE_ID) and HeyGen lip-syncs the audio.
   */
  voiceSource: z.enum(["heygen", "elevenlabs"]).optional(),
  elevenLabsVoiceId: z.string().optional(),
});
export type AvatarConfig = z.infer<typeof AvatarConfig>;

/**
 * Image finishing (ffmpeg renderer). Unset fields follow the LOOK_* settings in .env; with those unset too,
 * nothing is applied and the render is exactly as before.
 */
export const FinishConfig = z.object({
  /** Film grain strength, 0 (off) – 20. About 4–8 reads as natural camera noise. */
  grain: z.number().min(0).max(20).optional(),
  /** Nudge the presenter's brightness, saturation and tint towards the B-roll used in the video. */
  matchColor: z.boolean().optional(),
});
export type FinishConfig = z.infer<typeof FinishConfig>;

/** Release check before export. Tied to one render: a new render needs a new approval. */
export const ApprovalConfig = z.object({
  state: z.enum(["approved", "changes_requested"]),
  by: z.string().max(80),
  comment: z.string().max(2000).optional(),
  at: z.string(),
  /** The render (ProjectMetadata.renderedAt) this decision is about. */
  renderAt: z.string(),
});
export type ApprovalConfig = z.infer<typeof ApprovalConfig>;

/** How the video is built: a presenter for the hook then B-roll, or B-roll the whole way with a voiceover. */
export const VideoFormat = z.enum(["avatar_broll", "broll_voiceover"]);
export type VideoFormat = z.infer<typeof VideoFormat>;

/** The overall feel of the ad; suggests caption and music styles. */
export const StrategyTone = z.enum(["energetic", "professional", "premium", "warm"]);
export type StrategyTone = z.infer<typeof StrategyTone>;

/**
 * The idea behind the video. It steers which B-roll is picked (the concept, client and audience are
 * matched against the clip library on top of the spoken words) and suggests captions and music.
 */
export const CreativeStrategy = z.object({
  /** The concept / creative idea in a few sentences. */
  concept: z.string().max(2000).default(""),
  /** Client or brand the ad is for. */
  client: z.string().max(200).optional(),
  /** Who the ad speaks to. */
  audience: z.string().max(500).optional(),
  tone: StrategyTone.optional(),
  /** B-roll library categories to draw from. Empty or unset means the whole library. */
  brollCategories: z.array(z.string().max(60)).max(20).optional(),
});
export type CreativeStrategy = z.infer<typeof CreativeStrategy>;

/** One piece of an imported video: part of its own original ("self") or of a clip added to it ("clip:<id>"). */
export const SequencePiece = z.object({
  source: z.string().regex(/^(self|clip:[A-Za-z0-9_-]{1,60})$/),
  inMs: z.number().min(0).max(3_600_000),
  outMs: z.number().min(0).max(3_600_000),
  /** Shown in the editor ("New hook", the clip's file name). */
  label: z.string().max(120).optional(),
  /** Length of the whole source, so the editor can limit the times. */
  sourceMs: z.number().optional(),
});
export type SequencePiece = z.infer<typeof SequencePiece>;

/** At most this many hooks per script (the main hook plus alternatives). */
export const MAX_HOOKS = 5;

export const ProjectMetadata = z.object({
  id: z.string(),
  title: z.string(),
  scriptDe: z.string(),
  introMs: z.number().min(3000).max(10000).default(6000),
  /**
   * How long the presenter stays on screen before B-roll takes over.
   * "hook": until the end of the script's first sentence (timed from the real voice); "custom": introMs.
   */
  avatarUntil: z.enum(["hook", "custom"]).optional(),
  /**
   * The hook as the editor split it: the start of `scriptDe` that the presenter says on screen.
   * Without it (or when the script no longer starts with it) the hook is the script's first sentence.
   */
  hookDe: z.string().optional(),
  /**
   * Alternative hooks for the same body. "Create hook variants" renders one video per hook: this project
   * with its own hook, and one variant project per entry here.
   */
  hookVariants: z.array(z.string().max(400)).max(MAX_HOOKS - 1).optional(),
  /** On a hook variant: the project it was made from, and its label ("Hook B"). */
  variantOf: z.string().optional(),
  variantLabel: z.string().optional(),
  /** Unset means "avatar_broll" (all projects made before formats existed). */
  videoFormat: VideoFormat.optional(),
  creativeStrategy: CreativeStrategy.optional(),
  avatarZoom: z.number().min(1).max(2.5).default(1),
  aspectRatio: z.enum(ASPECTS).default("16:9"),
  /** Baked into final MP4 via ffmpeg (e.g. 1.2 = 20% faster). */
  outputSpeed: z.number().min(0.5).max(2).default(1),
  /** When true, entire video stays on talking-head avatar (no B-roll cuts). */
  fullAvatar: z.boolean().default(false),
  /** B-roll clip length in ms (lower = faster cuts). */
  brollCutMs: z.number().min(600).max(10000).optional(),
  /**
   * No B-roll shot is shorter than this (ms); shorter ones are merged into the shot before.
   * Unset follows BROLL_MIN_CLIP_MS; with that unset too, only sub-400 ms flashes are merged (as before).
   */
  brollMinClipMs: z.number().min(400).max(10000).optional(),
  /** Image finishing: grain and colour matching. */
  finish: FinishConfig.optional(),
  /** Release check (see ApprovalConfig). */
  approval: ApprovalConfig.optional(),
  /** Concept name for export file names ("Concept1" → Concept1_H1.mp4, Concept1_H2.mp4 …). Defaults to the title. */
  conceptName: z.string().max(80).optional(),
  /** Alternate avatar ↔ B-roll for editor-style pacing. */
  fastCuts: z.boolean().default(false),
  /** Catalog clip files that must appear in the video (placed where they match the script best). */
  brollPinned: z.array(z.string()).optional(),
  /** Catalog clip files never used for this project. */
  brollExcluded: z.array(z.string()).optional(),
  /** A finished video brought in from outside: its footage is the source clip, and nothing is generated for it. */
  imported: z.object({
    from: z.enum(["file", "meta"]),
    /** File name or ad name. */
    name: z.string().optional(),
    /** The Meta ad it came from ("meta:<id>"). */
    adId: z.string().optional(),
    width: z.number(),
    height: z.number(),
  }).optional(),
  /** Imported videos only: the pieces the video is joined from, in order. Unset: the whole original. */
  sequence: z.array(SequencePiece).min(1).max(20).optional(),
  /** Cuts edited by hand. Unset: the cuts are planned from the script and the B-roll settings. */
  edit: CutEdit.optional(),
  /** Text, logo, button and end card shown over the video (overlayModel.ts). */
  overlays: z.array(Overlay).max(30).optional(),
  /** Caption words corrected by hand. The voice and the script stay as they are. */
  captionText: z.object({
    /** The voice these words were corrected for (voiceKey); another voice needs new captions. */
    voice: z.string(),
    words: z.array(WordTimestamp.extend({ word: z.string().min(1).max(120) })).max(3000),
  }).optional(),
  avatar: AvatarConfig,
  /** When true, avatar clip audio is omitted from the final render. */
  muteAvatar: z.boolean().default(false),
  /** Avatar voice gain (HeyGen clips are quiet vs music beds). */
  avatarVolume: z.number().min(0).max(3).default(1.4),
  music: MusicConfig.optional(),
  captions: CaptionConfig.optional(),
  status: z.enum(["draft", "generating", "rendering", "done", "error"]).default("draft"),
  error: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Who made it, by name (dashboard/src/team.ts). Unset for work from before names were recorded. */
  createdBy: z.string().max(80).optional(),
  /** The last person to change it, and when; `updatedAt` also moves when the pipeline saves. */
  lastEdit: z.object({ by: z.string().max(80), at: z.string() }).optional(),
  outputFile: z.string().optional(),
  /** When the current final.mp4 was rendered; an approval names the render it is for. */
  renderedAt: z.string().optional(),
  /** The settings that produced the current final.mp4, so the editor can tell when the video is out of date. */
  renderedWith: z.record(z.string(), z.unknown()).optional(),
});
export type ProjectMetadata = z.infer<typeof ProjectMetadata>;

import { DEFAULT_MUSIC_FILE, MUSIC_TRACKS } from "./musicTracks.js";

export const DEFAULT_MUSIC: MusicConfig = {
  enabled: true,
  file: DEFAULT_MUSIC_FILE,
  volume: 0.2,
  youtubeUrl: MUSIC_TRACKS[0]?.youtubeUrl,
  title: `${MUSIC_TRACKS[0]?.title} — ${MUSIC_TRACKS[0]?.artist}`,
};

/** Concept, client and audience as one text, for matching B-roll and briefing the script writer. */
export function strategyText(strategy: CreativeStrategy | undefined): string {
  if (!strategy) return "";
  return [strategy.concept, strategy.client, strategy.audience].map((s) => s?.trim()).filter(Boolean).join(". ");
}

/** An approval counts only for the render it was given for: a new render needs a new approval. */
export function isApproved(meta: Pick<ProjectMetadata, "approval" | "status" | "renderedAt">): boolean {
  return meta.status === "done" && !!meta.renderedAt && meta.approval?.state === "approved" && meta.approval.renderAt === meta.renderedAt;
}

/**
 * Export file name: "<Concept>_H<n>" for a project with hook variants (H1 its own hook, H2… the variants),
 * otherwise "<Concept>". Only letters, digits, - and _ are kept.
 */
export function exportBaseName(meta: Pick<ProjectMetadata, "id" | "title" | "conceptName" | "variantLabel" | "hookVariants">,
  parent?: Pick<ProjectMetadata, "title" | "conceptName"> | null): string {
  const source = (parent ?? meta);
  const raw = source.conceptName?.trim() || source.title.replace(/\s+·\s+Hook [A-Z]$/, "").trim() || meta.id;
  const concept = raw.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss")
    .replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || meta.id;
  const letter = meta.variantLabel?.match(/Hook ([A-Z])$/)?.[1];
  if (letter) return `${concept}_H${letter.charCodeAt(0) - 64}`;
  if (meta.hookVariants?.some((h) => h.trim())) return `${concept}_H1`;
  return concept;
}

export function isVoiceoverFormat(meta: { videoFormat?: string }): boolean {
  return meta.videoFormat === "broll_voiceover";
}
