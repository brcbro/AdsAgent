/*
 * API shapes returned by the dashboard server. They mirror packages/core/src/metadata.ts,
 * captionPresets.ts and pipeline/src/agent-store.ts; those modules import Node APIs, so the
 * browser build keeps its own copies.
 */

import type { Aspect, Overlay } from "../../../../core/src/overlayModel";

export type ProjectStatus = "draft" | "generating" | "rendering" | "done" | "error";
export type AspectRatio = Aspect;

export interface MusicConfig {
  enabled?: boolean;
  file?: string;
  volume?: number;
  startOffsetMs?: number;
  youtubeUrl?: string;
  title?: string;
  duck?: boolean;
}

export interface CaptionConfig {
  presetId?: string;
  fontSize?: number;
  color?: string;
  bottomPercent?: number;
  background?: string;
}

/** "avatar_broll": presenter for the hook, then B-roll. "broll_voiceover": B-roll the whole way with a voiceover. */
export type VideoFormat = "avatar_broll" | "broll_voiceover";
export type StrategyTone = "energetic" | "professional" | "premium" | "warm";

/** The idea behind the video; steers B-roll and suggests captions and music (core/src/metadata.ts). */
export interface CreativeStrategy {
  concept: string;
  client?: string;
  audience?: string;
  tone?: StrategyTone;
  /** Library categories to draw B-roll from; empty = all. */
  brollCategories?: string[];
}

/** One shot of the video, in source time (core/src/cuts.ts). */
export interface Cut { startMs: number; endMs: number; kind: "talking_head" | "broll"; clip?: string; clipInMs?: number }
export interface CutEdit { durationMs: number; cuts: Cut[] }

/** A caption word with its time in the voice (core/src/captionLines.ts). */
export interface CaptionWord { word: string; startMs: number; endMs: number; newLine?: boolean }
/** Captions corrected by hand, for one voice. */
export interface CaptionText { voice: string; words: CaptionWord[] }

export interface SequencePiece { source: string; inMs: number; outMs: number; label?: string; sourceMs?: number }

export const MAX_HOOKS = 5;

export interface AvatarConfig {
  heygenAvatarId: string;
  name?: string;
  previewImageUrl?: string;
  gender?: "male" | "female";
  /** "private" = one of your own HeyGen avatars. */
  ownership?: "public" | "private";
  /** HeyGen voice that speaks the script. */
  voiceId?: string;
  voiceName?: string;
  /** HeyGen engine; unset follows HEYGEN_ENGINE ("auto"). */
  engine?: HeyGenEnginePreference;
  /** Avatar V blinking; unset follows HEYGEN_MORE_BLINKING. */
  moreBlinking?: boolean;
  /** Motion preset id or "none"; unset follows HEYGEN_MOTION_PRESET. */
  motionPreset?: string;
  /** "heygen": HeyGen speaks the script. "elevenlabs": ElevenLabs speaks it and HeyGen lip-syncs. */
  voiceSource?: "heygen" | "elevenlabs";
  elevenLabsVoiceId?: string;
}

export type HeyGenEnginePreference = "auto" | "avatar_v" | "heygen-avatar-6" | "avatar_iv" | "avatar_iii";
export interface MotionPreset { id: string; label: string; prompt: string; expressiveness: "default" | "less" }
export interface FinishConfig { grain?: number; matchColor?: boolean }
export interface ApprovalConfig { state: "approved" | "changes_requested"; by: string; comment?: string; at: string; renderAt: string }
export interface AvatarShortlist { avatarIds: string[]; updatedAt?: string }

export interface Project {
  id: string;
  title: string;
  scriptDe: string;
  introMs: number;
  /** "hook": presenter until the first sentence ends, then B-roll. "custom": introMs. */
  avatarUntil?: "hook" | "custom";
  /** The hook as split in the editor; the renderer hands over to B-roll after its last word. "" = use the first sentence. */
  hookDe?: string;
  /** Alternative hooks for the same body; "Create hook variants" makes one video per hook. */
  hookVariants?: string[];
  /** On a hook variant: the project it was made from and its label ("Hook B"). */
  variantOf?: string;
  variantLabel?: string;
  /** Unset = "avatar_broll". */
  videoFormat?: VideoFormat;
  creativeStrategy?: CreativeStrategy;
  avatarZoom: number;
  aspectRatio?: AspectRatio;
  outputSpeed?: number;
  fullAvatar?: boolean;
  brollCutMs?: number;
  /** Shortest B-roll shot (ms); unset follows BROLL_MIN_CLIP_MS. */
  brollMinClipMs?: number;
  finish?: FinishConfig;
  /** Release check; counts only while approval.renderAt === renderedAt (the server sends `approved`). */
  approval?: ApprovalConfig;
  renderedAt?: string;
  /** Settings behind the current video; missing for renders from before they were recorded. */
  renderedWith?: Partial<ProjectDraft>;
  /** Whether the current video shows a presenter, from the server; undefined when not known. */
  renderHasPresenter?: boolean;
  approved?: boolean;
  /** Export file name without .mp4 (e.g. Concept1_H2), from the server. */
  exportName?: string;
  conceptName?: string;
  fastCuts?: boolean;
  brollPinned?: string[];
  brollExcluded?: string[];
  /** Cuts edited by hand; unset = automatic. */
  edit?: CutEdit;
  captionText?: CaptionText;
  /** Imported videos: the pieces the video is joined from (core/src/metadata.ts). Unset: the whole original. */
  sequence?: SequencePiece[];
  /** Text, logo, button and end card over the video. */
  overlays?: Overlay[];
  avatar: AvatarConfig;
  muteAvatar?: boolean;
  avatarVolume?: number;
  music?: MusicConfig;
  captions?: CaptionConfig;
  status: ProjectStatus;
  error?: string;
  createdAt: string;
  updatedAt: string;
  /** Who made it, by name; unset for work from before names were recorded. */
  createdBy?: string;
  lastEdit?: { by: string; at: string };
  outputFile?: string;
  hasSourceClip?: boolean;
  /** A finished video brought in from outside; nothing is generated for it. */
  imported?: { from: "file" | "meta"; name?: string; adId?: string; width: number; height: number };
}

/** Fields the editor may change; everything else is owned by the server and pipeline. */
export const EDITABLE_FIELDS = [
  "title", "scriptDe", "hookDe", "introMs", "avatarUntil", "aspectRatio", "outputSpeed", "fullAvatar",
  "brollCutMs", "avatar", "music", "captions", "brollPinned", "brollExcluded", "hookVariants", "videoFormat", "creativeStrategy",
  "brollMinClipMs", "finish", "conceptName", "avatarZoom", "edit", "captionText", "overlays", "sequence",
] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];
export type ProjectDraft = Pick<Project, EditableField>;

/** A finished render kept in the project's history (packages/pipeline/src/versions.ts). */
export interface RenderVersion {
  id: string;
  createdAt: string;
  file: string;
  sizeBytes: number;
  settings: Partial<Pick<Project, "title" | "scriptDe" | "hookDe" | "aspectRatio" | "outputSpeed" | "introMs" | "avatarUntil" | "fullAvatar"
    | "brollCutMs" | "avatar" | "music" | "captions" | "brollPinned" | "brollExcluded" | "videoFormat" | "creativeStrategy" | "hookVariants" | "edit" | "captionText" | "overlays" | "sequence">>;
}

export interface CaptionPreset {
  id: string;
  name: string;
  fontFamily: string;
  fontWeight: number;
  fontSize: number;
  color: string;
  activeColor?: string;
  stroke: string;
  shadow: string;
  bottomPercent: number;
  background?: string;
  letterSpacing?: string;
  fontStyle?: string;
  popIn?: boolean;
  mode: "phrase" | "word";
  phraseWords?: number;
  /** "premium": calm, elegant styles for high-end brands. */
  look?: "social" | "premium";
  fadeMs?: number;
  /** The look in the exported video (core/src/captionExport.ts), from the server; previews draw from it. */
  export?: {
    family: string; bold: boolean; italic: boolean; assScale: number; cssScale: number;
    color: string; activeColor?: string; outline: number; outlineColor: string; shadow: number;
    box?: string; letterSpacingEm: number; words: number;
  };
}

export type MusicMood = "energetic" | "corporate" | "premium" | "warm" | "wellness";
export const MUSIC_MOODS: Array<{ id: MusicMood; label: string; description: string }> = [
  { id: "energetic", label: "Energetic", description: "Punchy social / TikTok beds" },
  { id: "corporate", label: "Corporate", description: "Calm, modern business and finance" },
  { id: "premium", label: "Premium", description: "Cinematic, high-end and luxury" },
  { id: "warm", label: "Warm", description: "Family, everyday life, friendly" },
  { id: "wellness", label: "Wellness", description: "Soft and calm: health, care, wellbeing" },
];

export interface MusicTrack {
  file: string;
  title: string;
  artist: string;
  mood?: MusicMood;
  /** Added by the user. */
  custom?: boolean;
  youtubeUrl?: string;
  available: boolean;
  previewUrl: string;
}

export interface BrollClip {
  file: string;
  name: string;
  preview: string;
  category: string;
  tags?: string[];
  sourceFolder?: string;
  /** How the category was decided; missing means hand-sorted into its folder. */
  source?: "folder" | "classifier" | "human";
  confidence?: number;
  needsReview?: boolean;
  classifiedAt?: string;
  description?: string;
  addedAt?: string;
  /** Still in the inbox, waiting for the classifier. */
  pending?: true;
  clipUrl: string | null;
  previewUrl: string | null;
}

export interface BrollIngestState {
  running: boolean;
  paused?: boolean;
  startedAt?: string;
  total: number;
  done: number;
  current?: string;
  errors: Array<{ file: string; message: string; at: string }>;
  lastRunAt?: string;
  lastResult?: string;
  log?: string[];
  categories: string[];
  threshold: number;
  inboxDir: string;
}

export interface BrollImportResult {
  imported: Array<{ source: string; file: string }>;
  skipped: Array<{ path: string; reason: string }>;
  category: string;
}

export interface StudioConfig {
  heygenApiVersion?: string;
  defaultAvatar?: HeyGenAvatar;
  scriptModel: string;
  voiceModel: string;
  voiceLanguage: string;
  llmProvider?: "anthropic" | "openrouter";
  outputFolder?: string;
  services?: { scripts: boolean; voice: boolean; avatar: boolean };
}

export interface RenderStatus {
  rendering: boolean;
  projectId?: string | null;
  /** Every project of a multi-video run (hook variants), in render order. */
  projectIds?: string[];
  source?: "editor" | "agent" | null;
  startedAt?: string | null;
  lastLine?: string | null;
}

export interface HeyGenAvatar {
  avatar_id: string;
  avatar_name: string;
  gender?: string;
  preview_image_url?: string;
  preview_video_url?: string;
  ownership?: "public" | "private";
  avatar_type?: string;
  default_voice_id?: string;
  supported_api_engines?: string[];
}

export interface HeyGenVoice {
  voice_id: string;
  name: string;
  language?: string;
  gender?: string;
  preview_audio_url?: string | null;
  type: "public" | "private";
}

/** An avatar's own voice; HeyGen speaks it through its ElevenLabs engine (voiceModel, e.g. eleven_v4). */
export interface AvatarVoice { avatarId: string; groupId: string | null; voice: HeyGenVoice | null; voiceModel: string }

/** The Library kept in the database (B-roll clips, previews, catalog, music), see pipeline/src/library-store.ts. */
export interface LibraryImportReport { added: number; replaced: number; identical: number; rejected: number; catalogEntries: number; bytes: number }

export interface LibraryStorage {
  running: boolean;
  activity?: "sync" | "export" | "import" | null;
  lastImport?: (LibraryImportReport & { at: string }) | null;
  lastError: string | null;
  last: { at: string; durationMs: number; stored: number; updated: number; restored: number; moved: number; unchanged: number;
    tooLarge: string[]; errors: Array<{ path: string; error: string }> } | null;
  status: { files: number; bytes: number; byKind: Record<"broll" | "preview" | "catalog" | "music", { files: number; bytes: number }> };
}

export interface AvatarPage {
  ownership?: "public" | "private";
  avatars: HeyGenAvatar[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export type JobStatus = "queued" | "running" | "script_review" | "needs_review" | "done" | "error" | "canceled";
export type JobStage = "script" | "voice" | "avatar" | "render" | "quality" | "complete";

export interface QualityCheck { name: string; result: "pass" | "warn" | "fail"; detail: string }
export interface QualityReport { passed: boolean; checkedAt: string; durationSeconds: number; checks: QualityCheck[] }

export interface AgentMessage { role: "user" | "assistant"; text: string; at: string }
export interface AgentSession { id: string; title: string; createdAt: string; messages: AgentMessage[]; titleLocked?: boolean; archivedAt?: string }
/** Chat list entry: no message bodies, just what the sidebar shows. */
export interface AgentSessionSummary {
  id: string; title: string; createdAt: string; updatedAt: string; messageCount: number; lastMessage?: AgentMessage; titleLocked?: boolean; archivedAt?: string; createdBy?: string;
}
/** The Team page (pipeline/src/team.ts). */
export interface TeamPerson { name: string; videos: number; approvals: number; chats: number; lastActiveAt: string }
export interface TeamActivity {
  id: string; kind: "created" | "edited" | "approved" | "changes_requested" | "brief_approved" | "chat"; person: string; at: string; title: string;
  projectId?: string; sessionId?: string; comment?: string;
}
export interface Team { people: TeamPerson[]; activity: TeamActivity[]; unattributed: number }
export interface ComplianceFinding { severity: "block" | "warn"; rule: string; match: string; message: string }
/** Result of /api/agent/script-check: claim findings plus the duration estimate the planner itself uses. */
export interface ScriptCheck { findings: ComplianceFinding[]; chars: number; minChars: number; maxChars: number; seconds: number; charsPerSecond: number }
export interface WorkerInfo { running: boolean; restarts: number; startedAt?: string; lastExit?: string; lastExitCode: number | null; log: string[] }

export interface AgentJob {
  productionMode?: "local" | "heygen";
  avatarId?: string;
  avatarName?: string;
  voiceId?: string;
  voiceName?: string;
  id: string;
  sessionId: string;
  projectId: string;
  brief: string;
  targetSeconds: number;
  autoProduce: boolean;
  status: JobStatus;
  stage: JobStage;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  scriptDe?: string;
  title?: string;
  reply?: string;
  visualPlan?: string[];
  rationale?: string;
  usedPatternIds?: string[];
  quality?: QualityReport;
  error?: string;
  approvedAt?: string;
  approvedBy?: string;
  rejectedAt?: string;
  rejectionNote?: string;
  hasProject?: boolean;
  events: Array<{ at: string; text: string }>;
}

export interface AgentState {
  sessions: AgentSessionSummary[];
  /** The most recent jobs plus every active one; older history loads through /api/agent/jobs. */
  jobs: AgentJob[];
  totalJobs: number;
  workerRunning: boolean;
  mode?: string;
}

/* ---------- Performance (ad metrics from Meta / Google / CSV) ---------- */
export type AdPlatform = "meta" | "google";
export interface AdAccount { id: string; platform: AdPlatform; externalId: string; name: string; currency?: string; status: "connected" | "csv" | "disconnected"; lastSyncAt?: string; connectionId?: string }
/** A Meta access token plus the ad accounts it reads; the token itself never reaches the browser. */
export interface MetaConnection {
  id: string; platform: "meta"; label: string; accountIds: string[]; apiVersion?: string; conversionActions?: string[]; leadActions?: string[];
  enabled: boolean; source: "env" | "dashboard"; tokenHint: string; createdAt: string; updatedAt: string;
}
export interface MetaConnectionInput { label?: string; accessToken?: string; accountIds?: string; apiVersion?: string; conversionActions?: string; leadActions?: string; enabled?: boolean }
export interface MetaConnectionTest { ok: true; accounts: Array<{ id: string; name: string; currency?: string; timezone?: string }> }
export interface PlatformAd {
  id: string; accountId: string; platform: AdPlatform; externalId: string; name: string; campaignName?: string; adsetName?: string;
  thumbnailUrl?: string; projectId?: string; variantKey?: string; firstSeen: string; lastSeen: string;
}
export interface LeaderboardRow {
  adId: string; windowDays: number; impressions: number; spend: number;
  hookRate?: number; holdRate?: number; ctr?: number; cpc?: number; cpa?: number; roas?: number; completionRate?: number;
  /** What `cpa` is the cost of; absent means purchases. */
  goal?: "leads" | "purchases";
  score: number; percentile: number; isWinner: boolean; isLoser: boolean; isFatigued: boolean; confidence: "low" | "medium" | "high"; computedAt: string;
  ad: PlatformAd; projectTitle?: string; diagnosis?: AdDiagnosis;
}
export type TodayButton =
  | { type: "brief"; fix: DiagnosisFix; label: string }
  | { type: "link"; href: string; label: string }
  | { type: "mark_done"; label: string }
  | { type: "sync"; label: string }
  | { type: "teardowns"; label: string };
/** One "Do this today" card: ranked, with a button that does real work. */
export interface TodayAction {
  id: string; kind: "pause" | "scale" | "refresh_hook" | "fix" | "clone" | "sync" | "teardowns";
  title: string; body: string; why?: string; impactEur?: number; impactLabel?: string; adId?: string; suggestionId?: string;
  primary: TodayButton; secondary: TodayButton[]; tone: "danger" | "success" | "warning" | "accent" | "neutral";
}
export interface ChangeSummary {
  ready: boolean; since?: string; until?: string;
  newWinners: Array<{ adId: string; name: string }>; lostWinners: Array<{ adId: string; name: string }>;
  newlyFatigued: Array<{ adId: string; name: string }>; newLosers: Array<{ adId: string; name: string }>;
  spend?: { before: number; after: number }; cpa?: { before: number; after: number }; goal?: "leads" | "purchases";
}
export interface AskAnswer { answer: string; citedAdIds: string[]; followUp: { adId: string; fix: Exclude<DiagnosisFix, "wait">; label: string } | null }
export type FunnelStage = "hook" | "hold" | "ctr" | "cpa";
export type DiagnosisFix = "new_hook" | "pacing" | "new_cta" | "landing_page" | "clone" | "wait";
/** Why an ad wins or loses: each funnel stage against the account, the bottleneck, and the fix. */
export interface AdDiagnosis {
  verdict: "needs_data" | "no_baseline" | "fatigued" | "weak_hook" | "weak_hold" | "weak_ctr" | "weak_cpa" | "strong" | "on_par";
  fix: DiagnosisFix;
  stages: Array<{ stage: FunnelStage; value?: number; baseline?: number; ratio?: number; level: "strong" | "ok" | "weak" | "unknown" }>;
  goal?: "leads" | "purchases"; weakStage?: FunnelStage; strongStages: FunnelStage[]; summary: string; needs?: { impressions: number; spend: number };
}
export interface PlatformSummary {
  platform: AdPlatform; accounts: number; ads: number; eligible: number; winners: number; losers: number; fatigued: number; spend: number;
  meanHookRate?: number; meanHoldRate?: number; meanCtr?: number; meanCpa?: number; meanPercentile: number; hookRateNote: string; holdRateNote: string;
}
export interface NormalizationReport { platforms: PlatformSummary[]; balanced: boolean; notes: string[] }
export interface PerformanceOverview {
  accounts: AdAccount[]; leaderboard: LeaderboardRow[];
  meta: { configured: boolean; connections: MetaConnection[]; accountIds: string[]; apiVersion?: string; conversionActions: string[] };
  google: { configured: boolean; customerIds: string[]; apiVersion?: string; loginCustomerId?: string };
  normalization: NormalizationReport;
  nightly: { enabled: boolean; hour: number; lastRun?: string; lastResult?: string };
  lastReport?: SyncReport;
  teardown: TeardownState;
  patternsUpdatedAt?: string;
  openSuggestions: number;
  today: TodayAction[];
  /** Data is old although a sync just ran: no ad has spent since this date. */
  deliveryStoppedOn?: string;
  changes: ChangeSummary;
  doneActions: Suggestion[];
  imports: Array<{ file: string; platform?: AdPlatform; rows: number; importedAt: string }>;
  inbox: { dir: string; files: string[] }; latestMetricDate?: string; projects: Array<{ id: string; title: string }>; syncing: boolean;
}
export interface SyncReport {
  files: Array<{ file: string; status: "imported" | "unchanged" | "error"; platform?: string; ads?: number; rows?: number; warnings?: string[]; error?: string }>;
  accounts: Array<{ accountId: string; name: string; status: "synced" | "error" | "skipped"; platform?: AdPlatform; connectionId?: string; connectionLabel?: string; from?: string; to?: string; ads?: number; rows?: number; error?: string }>;
  adsScored: number; winners: number; losers: number; fatigued: number; linked: number; at: string;
}
export interface AdSeriesPoint { date: string; impressions?: number; spend?: number; hookRate?: number; ctr?: number }
export interface TeardownStructure {
  hookText: string; bodyText: string; ctaText: string; hookType: string; angle: string; persona: string; emotionalTrigger: string;
  claimStructure: string; ctaStyle: string; addressForm: string; usesNumbers: boolean; hookNote: string;
}
export interface Teardown {
  adId: string; source: "own" | "external" | "competitor"; status: "done" | "needs_transcript" | "error"; adName?: string; projectId?: string;
  transcriptDe?: string; structure?: TeardownStructure;
  visual: { visualStyle: string; talkingHeadRatio?: number; cutsPer10s?: number; hasTextOverlay?: boolean; musicEnergy: string; durationS?: number };
  model?: string; error?: string; createdAt: string; updatedAt: string;
}
export interface TeardownReport {
  candidates: number; done: number; needsTranscript: number; errors: number; skipped: number; llmCalls: number; patterns: number;
  items: Array<{ adId: string; status: Teardown["status"]; error?: string }>;
}
export interface TeardownState {
  llmConfigured: boolean; auto: boolean; maxPerRun: number; running: boolean; whisper: boolean; creativesDir: string; competitorsDir: string;
  counts: { done: number; needsTranscript: number; errors: number; competitors: number }; last?: TeardownReport;
}
export interface Pattern {
  id: string; dimension: string; value: string; sampleSize: number; winnerShare: number; lift: number; hookLift?: number; ctrLift?: number;
  direction: "positive" | "negative"; evidence: Array<{ adId: string; adName?: string; percentile: number; hookRate?: number; ctr?: number; hookText?: string; isWinner: boolean }>;
  summaryEn: string; summaryDe: string; updatedAt: string; disabled: boolean;
}
export interface PatternsResponse {
  patterns: Pattern[]; hooks: Array<{ adId: string; adName?: string; hookText: string; hookType?: string; percentile: number }>; updatedAt?: string; promptBlock: string;
}
export type SuggestionKind = "ad_to_scale" | "ad_to_kill" | "refresh_hook" | "hook" | "angle" | "cta" | "variant_to_render" | "pacing";
export interface Suggestion {
  id: string; kind: SuggestionKind; projectId?: string; sessionId?: string; title: string; body: string; rationale: string;
  patternIds: string[]; exampleAdIds: string[]; score: number; status: "open" | "accepted" | "dismissed"; createdAt: string;
  acceptedAt?: string;
  snapshot?: { at: string; percentile?: number; hookRate?: number; ctr?: number; cpa?: number; spend?: number };
  outcome?: { status: "pending" | "improved" | "flat" | "worse" | "won" | "mixed" | "lost"; summary: string; measuredAt: string; adIds: string[] };
}
/* Autopilot: pipeline/src/ad-briefs.ts and dashboard/src/routes/autopilot.ts */
export interface AutopilotSetup {
  offer: string; audience: string; rules: string; hooks: number; seconds: number;
  presenter: { id: string; name: string; image?: string; gender?: string; ownership?: "public" | "private" } | null;
}
export interface BriefContent {
  title: string; angle: string; persona: string; painPoint: string; promise: string; tone: string;
  hooks: Array<{ text: string; idea: string }>; bodyDe: string; ctaDe: string; visualDirection: string[]; brollCategories: string[];
}
export interface HookCheck { findings: ComplianceFinding[]; chars: number; seconds: number }
export interface HookResult {
  projectId: string; label: string; impressions: number; spend: number; hookRate?: number; holdRate?: number; ctr?: number; cpa?: number; percentile: number; settled: boolean;
}
export type BriefVideoState = "waiting" | "making" | "failed" | "check" | "changes" | "ready" | "live" | "measured" | "missing";
export interface BriefVideo {
  projectId: string; label: string; hook: string; state: BriefVideoState; jobId?: string; detail?: string; error?: string; canRetry?: boolean;
  fileName: string; code: string; ads: Array<{ id: string; name: string }>; result?: HookResult;
}
export interface AutopilotBrief extends BriefContent {
  id: string; number: number; status: "review" | "approved" | "skipped"; why: string; tests: string; auto?: boolean; notes?: string[];
  presenter: AutopilotSetup["presenter"]; sourceBriefs: number[]; sources: string[];
  createdAt: string; approvedAt?: string; approvedBy?: string; skippedReason?: string; checks: HookCheck[]; videos: BriefVideo[];
  results?: { measuredAt: string; hooks: HookResult[]; average: { hookRate?: number; ctr?: number }; best?: string; summary: string; complete: boolean };
}
export interface AutopilotState {
  setup: AutopilotSetup | null; auto: boolean; llmConfigured: boolean; writing: { since: string; what: "new" | "rewrite" } | null; writeError: string | null;
  knows: { ads: number; analysed: number; briefs: number; accounts: number };
  briefs: AutopilotBrief[];
}
export interface KbBriefing {
  id: string; angle: string; persona: string; painPoint: string; promise: string; tone: string; visualDirection: string[];
  hookConcepts: string[]; bodyConcept: string; ctaConcepts: string[]; source: string; usedPatternIds?: string[]; file: string; createdAt: string;
}
export interface ProjectPerformance { ads: number; winners: number; fatigued: number; spend: number; impressions: number; bestHookRate?: number; bestCtr?: number; bestVariantKey?: string }
