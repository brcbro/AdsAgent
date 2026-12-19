import type { CaptionPreset } from "./captionPresets.js";
import { FONT_FACES, fontFace, type FontName } from "./fontFaces.js";

export type CaptionExportInput = Pick<CaptionPreset, "fontFamily" | "fontWeight" | "color" | "stroke" | "shadow" | "mode">
  & Partial<Pick<CaptionPreset, "activeColor" | "background" | "letterSpacing" | "fontStyle" | "phraseWords" | "look">>;

/**
 * What a caption style looks like in the exported video. The ffmpeg renderer draws from this, and the dashboard
 * sends it to the browser with each preset, so the previews show what the export will contain.
 */
export type CaptionExport = {
  family: string;
  bold: boolean;
  italic: boolean;
  /** Renderer (libass) font size per caption px: keeps every typeface at the same visual size as Arial. */
  assScale: number;
  /** CSS font size per renderer px: libass sizes a font by its line height, CSS by its em square. */
  cssScale: number;
  color: string;
  /** Phrase styles: colour of the word being spoken. */
  activeColor?: string;
  /** Outline drawn outside the letters, px. */
  outline: number;
  outlineColor: string;
  /** Hard drop shadow offset, px (black at 50%). */
  shadow: number;
  /** Box behind the text. */
  box?: string;
  letterSpacingEm: number;
  /** Words shown together. */
  words: number;
};

/** The bundled typeface for the first name in a style's CSS font list. */
function faceName(fontFamily: string): FontName {
  const first = fontFamily.split(",")[0].replace(/['"]/g, "").trim().toLowerCase();
  if (first === "arial black") return "Arial Black";
  if (first === "impact") return "Impact";
  if (first === "poppins") return "Poppins";
  if (/georgia|times/.test(first)) return "Georgia";
  return "Arial";
}

function isWhite(color: string): boolean { return /^#f{3}(f{3})?$/i.test(color); }
function isSeeThrough(color: string): boolean {
  return color === "transparent" || Number(color.match(/^rgba\([^)]*,\s*([\d.]+)\s*\)$/i)?.[1] ?? 1) < 1;
}

export function captionExport(style: CaptionExportInput): CaptionExport {
  const name = faceName(style.fontFamily);
  const face = fontFace(name);
  const active = style.activeColor;
  // Word styles show one word at a time, so they have one colour: the style's signature one. Most presets
  // keep it in `color`; the karaoke ones have white or faded text there and the signature in `activeColor`.
  const wordColor = active && (isWhite(style.color) || isSeeThrough(style.color)) ? active : style.color;
  const stroke = style.stroke.match(/^([\d.]+)px\s*(.*)$/);
  const shadowY = style.shadow.match(/^\s*-?\d+(?:px)?\s+(-?\d+)px/);
  const box = style.background && !["none", "transparent"].includes(style.background) ? style.background : undefined;
  const perPhrase = style.look === "premium" ? Math.max(2, style.phraseWords ?? 5) : style.phraseWords ?? 5;
  return {
    family: face.family,
    // These faces are already heavy: a bold flag would thicken them artificially.
    bold: !face.heavy && style.fontWeight >= 600,
    italic: style.fontStyle === "italic",
    assScale: name === "Georgia" ? 1 : (face.line / FONT_FACES.Arial.line) * (face.scale ?? 1),
    cssScale: 1 / face.line,
    color: style.mode === "word" ? wordColor : style.color,
    activeColor: style.mode === "phrase" && active && active !== style.color ? active : undefined,
    // The box replaces the outline and the shadow.
    outline: stroke && !box ? Number(stroke[1]) : 0,
    outlineColor: stroke?.[2] || "#000000",
    shadow: box || !style.shadow || style.shadow === "none" ? 0 : shadowY ? Math.max(1, Math.min(3, Math.abs(Number(shadowY[1])))) : 1,
    box,
    letterSpacingEm: Number(style.letterSpacing?.match(/^(-?[\d.]+)em$/)?.[1] ?? 0),
    words: style.mode === "word" ? 1 : Math.max(1, Math.min(10, perPhrase)),
  };
}
