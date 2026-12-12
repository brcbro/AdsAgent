import fs from "node:fs";
import path from "node:path";
import type { Beat, WordTimestamp } from "@ai-ads/core";
import { ffmpegTimeoutMs, probeMediaDurationMs, runMedia } from "./media-exec.js";
import {
  appendCtaArrowToAss,
  ctaButtonOverlayFilters,
  ctaTiming,
  CTA_DURATION_MS,
  CTA_TEXT,
  ensureCtaButtonPngs,
} from "./cta-overlay.js";

const FPS = 30;

/**
 * Where to start reading a B-roll clip so the whole beat fits inside it. A start too close to the clip's end
 * would give ffmpeg a short segment, and concat would then pull every later shot (and the lip-sync) early.
 */
export function clampClipInMs(clipInMs: number | undefined, clipDurationMs: number | undefined, beatMs: number): number {
  const start = Math.max(0, clipInMs ?? 0);
  if (!clipDurationMs || !Number.isFinite(clipDurationMs) || clipDurationMs <= 0) return start;
  return Math.max(0, Math.min(start, Math.floor(clipDurationMs - beatMs)));
}

/** B-roll beats with their clip start clamped to each clip's real length (clips that cannot be probed are left as they are). */
export async function clampBrollToClipLengths(beats: Beat[], probe: (file: string) => Promise<number> = probeMediaDurationMs): Promise<Beat[]> {
  const lengths = new Map<string, number | undefined>();
  for (const b of beats) {
    if (b.kind !== "broll" || !b.clipPath || lengths.has(b.clipPath)) continue;
    lengths.set(b.clipPath, await probe(b.clipPath).catch(() => undefined));
  }
  return beats.map((b) => {
    if (b.kind !== "broll" || !b.clipPath) return b;
    const clipInMs = clampClipInMs(b.clipInMs, lengths.get(b.clipPath), b.endMs - b.startMs);
    return clipInMs === (b.clipInMs ?? 0) ? b : { ...b, clipInMs };
  });
}

/** The ffmpeg command line after the inputs. A muted avatar without music has no audio stream at all. */
export function buildFfmpegOutputArgs(opts: { filterScript: string; muteAvatar: boolean; musicPath?: string; durSec: number; outFile: string }): string[] {
  const silent = opts.muteAvatar && !opts.musicPath;
  return [
    "-filter_complex_script", opts.filterScript,
    "-map", "[vout]",
    ...(silent ? ["-an"] : ["-map", "[aout]"]),
    "-t", opts.durSec.toFixed(3),
    "-c:v", "libx264", "-preset", "fast", "-crf", "18",
    ...(silent ? [] : ["-c:a", "aac", "-b:a", "192k"]),
    "-movflags", "+faststart",
    opts.outFile,
  ];
}

export function resolveFfmpegBin(): string {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  const full = "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg";
  if (fs.existsSync(full)) return full;
  return "ffmpeg";
}

export type FfmpegCaptionStyle = {
  fontFamily: string;
  fontWeight: number;
  fontSize: number;
  color: string;
  stroke: string;
  shadow: string;
  bottomPercent: number;
  fontStyle?: string;
  mode: "phrase" | "word";
  uppercase?: boolean;
  /**
   * "premium" presets export with their own typeface, letter spacing, background box, phrase length and
   * fades. Older (social) presets keep the export they always had.
   */
  look?: "social" | "premium";
  background?: string;
  letterSpacing?: string;
  phraseWords?: number;
  fadeMs?: number;
};

export type FfmpegRenderInput = {
  avatarPath: string;
  durationMs: number;
  beats: Beat[];
  words: WordTimestamp[];
  captionStyle: FfmpegCaptionStyle;
  avatarZoom: number;
  avatarVolume: number;
  muteAvatar: boolean;
  musicPath?: string;
  musicStartMs?: number;
  /** Lower the music bed while the voice speaks (default true). */
  duckMusic?: boolean;
  width: number;
  height: number;
  outFile: string;
  workDir: string;
  /**
   * Show the "Klicke unten auf den Link!" CTA button in the last 4 seconds of the export.
   * Off by default; turn it on per render with `ctaEnabled: true` or the `--cta` flag.
   */
  ctaEnabled?: boolean;
  outputSpeed?: number;
  /** Image finishing: film grain (0 = off) and colour matching of the presenter to the B-roll. */
  finish?: { grain: number; matchColor: boolean };
};

export type ColorStats = { y: number; u: number; v: number; sat: number };

/** Average brightness, chroma and saturation of a stretch of video (sampled at 2 fps, downscaled). */
export async function measureColor(file: string, startMs: number, durationMs: number): Promise<ColorStats | undefined> {
  try {
    const { stdout } = await runMedia(resolveFfmpegBin(), [
      "-hide_banner", "-nostats", "-ss", (startMs / 1000).toFixed(3), "-t", (durationMs / 1000).toFixed(3), "-i", file,
      "-vf", "fps=2,scale=160:-2,signalstats,metadata=print:file=-", "-an", "-f", "null", "-",
    ], { maxBuffer: 16 * 1024 * 1024, timeoutMs: ffmpegTimeoutMs(durationMs) });
    return parseSignalStats(stdout);
  } catch {
    return undefined; // Colour matching is a finish: a clip that cannot be read is left out.
  }
}

export function parseSignalStats(text: string): ColorStats | undefined {
  const avg = (key: string) => {
    const values = [...text.matchAll(new RegExp(`lavfi\\.signalstats\\.${key}=([\\d.]+)`, "g"))].map((m) => Number(m[1]));
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
  };
  const [y, u, v, sat] = [avg("YAVG"), avg("UAVG"), avg("VAVG"), avg("SATAVG")];
  return y === undefined || u === undefined || v === undefined || sat === undefined ? undefined : { y, u, v, sat };
}

export function averageStats(stats: Array<ColorStats | undefined>): ColorStats | undefined {
  const ok = stats.filter((s): s is ColorStats => !!s);
  if (!ok.length) return undefined;
  const mean = (k: keyof ColorStats) => ok.reduce((a, s) => a + s[k], 0) / ok.length;
  return { y: mean("y"), u: mean("u"), v: mean("v"), sat: mean("sat") };
}

/**
 * Filters that move the presenter half-way towards the B-roll's brightness, saturation and tint, within
 * small limits, so the cut between them does not jump. Empty when nothing needs changing.
 */
export function colorMatchFilter(avatar: ColorStats, broll: ColorStats, strength = 0.5): string {
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
  const dy = clamp((broll.y - avatar.y) * strength, -20, 20);
  const satRatio = avatar.sat > 1 ? clamp(1 + (broll.sat / avatar.sat - 1) * strength, 0.8, 1.25) : 1;
  const du = Math.round(clamp((broll.u - avatar.u) * strength, -6, 6));
  const dv = Math.round(clamp((broll.v - avatar.v) * strength, -6, 6));
  const parts: string[] = [];
  if (Math.abs(dy) >= 1 || Math.abs(satRatio - 1) >= 0.02) {
    parts.push(`eq=brightness=${(dy / 255).toFixed(4)}:saturation=${satRatio.toFixed(3)}`);
  }
  const shift = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
  if (du || dv) parts.push(`lutyuv=u='clip(val${shift(du)},16,240)':v='clip(val${shift(dv)},16,240)'`);
  return parts.join(",");
}

/** Temporal film grain over the whole picture (before captions, so text stays clean). */
export function grainFilter(grain: number): string {
  const g = Math.round(Math.max(0, Math.min(20, grain)));
  return g ? `noise=alls=${g}:allf=t+u` : "";
}

function msToAss(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const cs = Math.floor((ms % 1000) / 10);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function hexToAssBgr(hex: string): string {
  const h = hex.replace("#", "");
  if (h.length !== 6) return "&H00FFFFFF";
  const r = h.slice(0, 2);
  const g = h.slice(2, 4);
  const b = h.slice(4, 6);
  return `&H00${b}${g}${r}`.toUpperCase();
}

function assFontName(style: FfmpegCaptionStyle): string {
  // Georgia ships with Windows and macOS; libass finds it by name.
  if (style.look === "premium" && /georgia|times|serif/i.test(style.fontFamily.split(",")[0] ?? "")) return "Georgia";
  if (style.look === "premium") return "Arial";
  if (/poppins/i.test(style.fontFamily)) {
    return style.fontStyle === "italic" ? "Arial Bold Italic" : "Arial Bold";
  }
  return style.fontWeight >= 700 ? "Arial Bold" : "Arial";
}

function outlinePx(stroke: string): number {
  const m = stroke.match(/(\d+)px/);
  return m ? parseInt(m[1], 10) : 0;
}

/** CSS rgba()/#hex → ASS &HAABBGGRR (ASS alpha: 00 opaque, FF transparent). */
export function cssColorToAss(css: string): string | undefined {
  const rgba = css.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/i);
  const hex = css.match(/^#([0-9a-f]{6})$/i);
  let r: number, g: number, b: number, a = 1;
  if (rgba) [r, g, b, a] = [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] === undefined ? 1 : Number(rgba[4])];
  else if (hex) [r, g, b] = [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16));
  else return undefined;
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0").toUpperCase();
  return `&H${h(255 * (1 - Math.max(0, Math.min(1, a))))}${h(b)}${h(g)}${h(r)}`;
}

/** Letter spacing in ASS pixels from a CSS em value. */
function assSpacing(style: FfmpegCaptionStyle): number {
  const em = style.letterSpacing?.match(/^(-?[\d.]+)em$/);
  return em ? Math.round(Number(em[1]) * style.fontSize * 10) / 10 : 0;
}

/** ASS shadow depth from a CSS text-shadow ("0 1px 6px …" → 1). */
function assShadow(style: FfmpegCaptionStyle): number {
  if (!style.shadow || style.shadow === "none") return 0;
  const y = style.shadow.match(/^\s*-?\d+(?:px)?\s+(-?\d+)px/);
  return y ? Math.max(1, Math.min(3, Math.abs(Number(y[1])))) : 1;
}

function escapeAss(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}");
}

export function buildAss(words: WordTimestamp[], style: FfmpegCaptionStyle, height: number): string {
  const premium = style.look === "premium";
  const font = assFontName(style);
  const primary = hexToAssBgr(style.color);
  const marginV = Math.round(height * (style.bottomPercent / 100));
  const bold = style.fontWeight >= 700 ? -1 : 0;
  const italic = style.fontStyle === "italic" ? -1 : 0;
  // Premium: a translucent box (BorderStyle 3 draws the outline colour as a box, the outline width as padding).
  const box = premium && style.background && style.background !== "none" ? cssColorToAss(style.background) : undefined;
  const borderStyle = box ? 3 : 1;
  const outline = box ? Math.round(style.fontSize * 0.32) : outlinePx(style.stroke);
  const outlineColour = box ?? "&H00000000";
  const shadow = premium ? (box ? 0 : assShadow(style)) : 2;
  const spacing = premium ? assSpacing(style) : 0;
  const fade = premium && style.fadeMs ? `{\\fad(${style.fadeMs},${style.fadeMs})}` : "";

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: ${height}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Pop,${font},${style.fontSize},${primary},&H000000FF,${outlineColour},&H80000000,${bold},${italic},0,0,100,100,${spacing},0,${borderStyle},${outline},${shadow},2,48,48,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines: string[] = [];
  if (style.mode === "word") {
    for (const w of words) {
      const endMs = Math.max(w.endMs, w.startMs + 80);
      const text = style.uppercase ? w.word.toUpperCase() : w.word;
      lines.push(
        `Dialogue: 0,${msToAss(w.startMs)},${msToAss(endMs)},Pop,,0,0,0,,${escapeAss(text)}`,
      );
    }
  } else {
    const chunk = premium ? Math.max(2, Math.min(10, style.phraseWords ?? 5)) : 5;
    for (let i = 0; i < words.length; i += chunk) {
      const slice = words.slice(i, i + chunk);
      if (!slice.length) continue;
      const startMs = slice[0].startMs;
      const endMs = slice[slice.length - 1].endMs;
      const text = style.uppercase
        ? slice.map((w) => w.word).join(" ").toUpperCase()
        : slice.map((w) => w.word).join(" ");
      lines.push(
        `Dialogue: 0,${msToAss(startMs)},${msToAss(endMs)},Pop,,0,0,0,,${fade}${escapeAss(text)}`,
      );
    }
  }

  return header + lines.join("\n") + "\n";
}

/** Scale/crop to fill frame; optional zoom on avatar segments. */
function fitFrame(w: number, h: number, zoom = 1): string {
  const zw = Math.round(w * zoom);
  const zh = Math.round(h * zoom);
  return `scale=${zw}:${zh}:force_original_aspect_ratio=increase,crop=${w}:${h},fps=${FPS},format=yuv420p,setsar=1`;
}

export async function renderWithFfmpeg(input: FfmpegRenderInput): Promise<string> {
  const {
    avatarPath,
    durationMs,
    beats,
    words,
    captionStyle,
    avatarZoom,
    avatarVolume,
    muteAvatar,
    musicPath,
    musicStartMs = 0,
    duckMusic = true,
    width,
    height,
    outFile,
    workDir,
    ctaEnabled = process.argv.includes("--cta") && !process.argv.includes("--no-cta"),
    outputSpeed = 1,
    finish,
  } = input;

  const skipCta = !ctaEnabled;

  fs.mkdirSync(workDir, { recursive: true });
  const ctaWorkDir = path.join(workDir, "cta");
  let ctaBlueIdx = 0;
  let ctaWhiteIdx = 0;
  let ctaTimingInfo = ctaTiming(durationMs, outputSpeed);

  const assPath = path.join(workDir, "captions.ass");
  let assContent = buildAss(words, captionStyle, height);
  if (!skipCta) {
    assContent = appendCtaArrowToAss(assContent, durationMs, height, captionStyle.bottomPercent, outputSpeed);
    console.log(`[ffmpeg] CTA last ${CTA_DURATION_MS / 1000}s — blue pill → click → white pill`);
  }
  fs.writeFileSync(assPath, assContent);

  const timeline = (await clampBrollToClipLengths(beats)).sort((a, b) => a.startMs - b.startMs);
  const brollPaths = [...new Set(timeline.filter((b) => b.kind === "broll" && b.clipPath).map((b) => b.clipPath!))];
  const clipInputIdx = new Map<string, number>();
  brollPaths.forEach((p, i) => clipInputIdx.set(p, i + 1));

  const inputs: string[] = ["-y", "-i", avatarPath];
  for (const clipPath of brollPaths) inputs.push("-i", clipPath);
  const musicIdx = brollPaths.length + 1;
  if (musicPath) inputs.push("-i", musicPath);

  let nextInputIdx = brollPaths.length + 1 + (musicPath ? 1 : 0);
  let ctaBluePath: string | undefined;
  let ctaWhitePath: string | undefined;
  if (!skipCta) {
    const pngs = await ensureCtaButtonPngs(ctaWorkDir);
    ctaBluePath = pngs.blue;
    ctaWhitePath = pngs.white;
    inputs.push("-i", ctaBluePath, "-i", ctaWhitePath);
    ctaBlueIdx = nextInputIdx;
    ctaWhiteIdx = nextInputIdx + 1;
  }

  const durSec = durationMs / 1000;
  let avatarGrade = "";
  if (finish?.matchColor && brollPaths.length && timeline.some((b) => b.kind !== "broll")) {
    const sampled = timeline.filter((b) => b.kind === "broll" && b.clipPath).slice(0, 6);
    const brollStats = averageStats(await Promise.all(sampled.map((b) => measureColor(b.clipPath!, b.clipInMs ?? 0, Math.min(2000, b.endMs - b.startMs)))));
    const avatarStats = await measureColor(avatarPath, 0, Math.min(8000, durationMs));
    if (brollStats && avatarStats) {
      avatarGrade = colorMatchFilter(avatarStats, brollStats);
      console.log(`[ffmpeg] Presenter colour matched to B-roll${avatarGrade ? `: ${avatarGrade}` : " (already close)"}`);
    } else console.log("[ffmpeg] Colour match skipped: could not read the clips");
  }
  const fitAvatar = fitFrame(width, height, avatarZoom) + (avatarGrade ? `,${avatarGrade}` : "");
  const grain = grainFilter(finish?.grain ?? 0);
  const fitBroll = fitFrame(width, height, 1);

  const segLabels: string[] = [];
  const filters: string[] = [];

  timeline.forEach((beat, i) => {
    const seg = `seg${i}`;
    segLabels.push(`[${seg}]`);
    const dur = ((beat.endMs - beat.startMs) / 1000).toFixed(3);
    if (beat.kind === "broll" && beat.clipPath) {
      const idx = clipInputIdx.get(beat.clipPath)!;
      const clipStart = ((beat.clipInMs ?? 0) / 1000).toFixed(3);
      // Safety net: a clip shorter than its beat holds its last frame, so every segment is exactly `dur` long.
      filters.push(
        `[${idx}:v]trim=start=${clipStart}:duration=${dur},setpts=PTS-STARTPTS,${fitBroll},` +
          `tpad=stop_mode=clone:stop_duration=${dur},trim=duration=${dur},setpts=PTS-STARTPTS[${seg}]`,
      );
    } else {
      const start = (beat.startMs / 1000).toFixed(3);
      filters.push(
        `[0:v]trim=start=${start}:duration=${dur},setpts=PTS-STARTPTS,${fitAvatar}[${seg}]`,
      );
    }
  });

  filters.push(`${segLabels.join("")}concat=n=${segLabels.length}:v=1:a=0[vcat]`);

  const assEsc = `'${assPath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "'\\''")}'`;
  if (grain) filters.push(`[vcat]${grain}[vgrain]`);
  filters.push(`[${grain ? "vgrain" : "vcat"}]ass=filename=${assEsc}[vsub]`);
  if (!skipCta && ctaBluePath && ctaWhitePath) {
    filters.push(
      ...ctaButtonOverlayFilters(
        "vsub",
        "vout",
        ctaBlueIdx,
        ctaWhiteIdx,
        width,
        height,
        captionStyle.bottomPercent,
        ctaTimingInfo,
      ),
    );
  } else {
    filters.push("[vsub]copy[vout]");
  }

  const audioFilters: string[] = [];
  if (muteAvatar) {
    if (musicPath) {
      audioFilters.push(
        `[${musicIdx}:a]atrim=start=${(musicStartMs / 1000).toFixed(3)}:duration=${durSec.toFixed(3)},asetpts=PTS-STARTPTS[aout]`,
      );
    }
  } else if (musicPath) {
    audioFilters.push(
      `[${musicIdx}:a]atrim=start=${(musicStartMs / 1000).toFixed(3)}:duration=${durSec.toFixed(3)},asetpts=PTS-STARTPTS[vm]`,
    );
    if (duckMusic) {
      // The voice feeds both the mix and the sidechain that ducks the music under it.
      audioFilters.push(`[0:a]volume=${avatarVolume.toFixed(2)},asplit=2[va][vsc]`);
      audioFilters.push("[vm][vsc]sidechaincompress=threshold=0.04:ratio=6:attack=20:release=400[vmd]");
    } else {
      audioFilters.push(`[0:a]volume=${avatarVolume.toFixed(2)}[va]`);
      audioFilters.push("[vm]anull[vmd]");
    }
    audioFilters.push("[va][vmd]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]");
  } else {
    audioFilters.push(`[0:a]volume=${avatarVolume.toFixed(2)}[aout]`);
  }

  const filterScript = path.join(workDir, "filter.txt");
  fs.writeFileSync(filterScript, [...filters, ...audioFilters].join(";"));

  const args = [...inputs, ...buildFfmpegOutputArgs({ filterScript, muteAvatar, musicPath, durSec, outFile })];

  const brollCount = timeline.filter((b) => b.kind === "broll").length;
  console.log(`[ffmpeg] Concat ${timeline.length} segments (${brollCount} B-roll video cuts) + captions…`);
  const t0 = Date.now();
  await runMedia(resolveFfmpegBin(), args, { maxBuffer: 128 * 1024 * 1024, timeoutMs: ffmpegTimeoutMs(durationMs) });
  console.log(`[ffmpeg] Done (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  return outFile;
}
