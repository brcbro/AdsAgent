/*
 * Text, logo, button and end card overlays: their shape and timing. No imports: the renderer and the browser both
 * use this file, so the preview shows an overlay exactly when the export does.
 */

export const OVERLAY_FONTS = ["Arial", "Arial Black", "Impact", "Georgia", "Poppins"] as const;
export type OverlayFont = (typeof OVERLAY_FONTS)[number];

export type OverlayTiming =
  | { mode: "all" }
  /** Between two moments of the voice. */
  | { mode: "range"; startMs: number; endMs: number }
  /** The last `ms` of the video, whatever its length. */
  | { mode: "last"; ms: number };

export interface Overlay {
  id: string;
  type: "text" | "logo" | "cta" | "endcard";
  timing: OverlayTiming;
  /** Centre of the overlay, in % of the frame. Not used by end cards, which fill it. */
  x: number;
  y: number;
  /** Text and button: letter size in px of a 1080-wide frame. Logo: width in % of the frame. End card: headline size. */
  size: number;
  /** Text, button label, or end card headline. */
  text?: string;
  /** End card: the smaller line under the headline. */
  subtext?: string;
  /** End card: button label; empty for none. */
  button?: string;
  /** End card: show the brand logo. */
  showLogo?: boolean;
  /** Letter colour. */
  color?: string;
  /** Text: box colour, unset for none. Button: its colour. End card: the background. */
  background?: string;
  /** End card: button colour. */
  accent?: string;
  font?: OverlayFont;
}

export interface Brand {
  name: string;
  /** Buttons and end card accents. */
  primary: string;
  /** Text on the primary colour. */
  onPrimary: string;
  /** End card background. */
  background: string;
  ctaText: string;
  font: OverlayFont;
  /** The uploaded logo; `version` changes with every upload. */
  logo?: { version: string; width: number; height: number };
}

export const OVERLAY_FADE_MS = 200;

/** The formats a video can have. 4:5 and 1:1 are Meta feed formats. */
export const ASPECTS = ["9:16", "4:5", "1:1", "16:9"] as const;
export type Aspect = (typeof ASPECTS)[number];

/** Frame size of a format in px. Its short side is always 1080, so sizes in px mean the same in every format. */
export function overlayFrame(aspect: string | undefined): { width: number; height: number } {
  switch (aspect) {
    case "9:16": return { width: 1080, height: 1920 };
    case "4:5": return { width: 1080, height: 1350 };
    case "1:1": return { width: 1080, height: 1080 };
    default: return { width: 1920, height: 1080 };
  }
}

/** When the overlay is on screen, within the video; null when its time lies outside. */
export function overlaySpan(timing: OverlayTiming, durationMs: number): { startMs: number; endMs: number } | null {
  const [from, to] = timing.mode === "all" ? [0, durationMs]
    : timing.mode === "last" ? [durationMs - timing.ms, durationMs]
    : [timing.startMs, timing.endMs];
  const startMs = Math.round(Math.max(0, from));
  const endMs = Math.round(Math.min(durationMs, to));
  return endMs - startMs >= 100 ? { startMs, endMs } : null;
}

/** Fade lengths: none at the very start (the first frame is the thumbnail) or end of the video. */
export function overlayFades(span: { startMs: number; endMs: number }, durationMs: number): { inMs: number; outMs: number } {
  const fade = Math.min(OVERLAY_FADE_MS, Math.floor((span.endMs - span.startMs) / 2));
  return { inMs: span.startMs <= 0 ? 0 : fade, outMs: span.endMs >= durationMs ? 0 : fade };
}

/** 0 (not shown) to 1 at a moment of the video. */
export function overlayOpacity(timing: OverlayTiming, durationMs: number, ms: number): number {
  const span = overlaySpan(timing, durationMs);
  if (!span || ms < span.startMs || (ms >= span.endMs && span.endMs < durationMs)) return 0;
  const { inMs, outMs } = overlayFades(span, durationMs);
  const into = inMs ? (ms - span.startMs) / inMs : 1;
  const left = outMs ? (span.endMs - ms) / outMs : 1;
  return Math.max(0, Math.min(1, into, left));
}

/** Drawing order: end cards cover the other overlays. Captions are drawn on top of everything. */
export function overlayOrder<T extends Pick<Overlay, "type">>(overlays: T[]): T[] {
  return [...overlays.filter((o) => o.type !== "endcard"), ...overlays.filter((o) => o.type === "endcard")];
}

/** Every word an overlay shows, for the claim check. */
export function overlayText(o: Pick<Overlay, "type" | "text" | "subtext" | "button">): string {
  if (o.type === "logo") return "";
  return (o.type === "endcard" ? [o.text, o.subtext, o.button] : [o.text]).map((t) => t?.trim()).filter(Boolean).join("\n");
}
