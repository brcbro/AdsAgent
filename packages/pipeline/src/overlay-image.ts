import fs from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { FONTS_DIR, fontFace, overlayFades, overlayFrame, overlayOrder, overlaySpan, overlayText, type Overlay, type ProjectMetadata } from "@ai-ads/core";
import { brandLogoFile, pngSize } from "./brand.js";
import { assertScriptCompliant } from "./compliance.js";

/*
 * Draws an overlay as a transparent PNG. The player and the renderer both use this picture, so what is placed in the
 * Studio is what ends up in the video.
 */

// Text uses the bundled typefaces; the system's are only there for emoji and other symbols.
const FONT = { loadSystemFonts: true, fontDirs: [FONTS_DIR], defaultFontFamily: "Arimo" };
const LINE = 1.2;
const EMOJI_FONT = "Segoe UI Emoji";
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type Type = { font: string; size: number; weight: 400 | 700 };
const typeOf = (font: string | undefined, size: number): Type => ({
  font: font ?? "Arial",
  size,
  weight: fontFace(font).heavy ? 400 : 700,
});
const attrs = (t: Type) => `font-family="${esc(t.font === EMOJI_FONT ? t.font : fontFace(t.font).family)}" font-size="${t.size * (fontFace(t.font).scale ?? 1)}" font-weight="${t.weight}"`;

const widths = new Map<string, number>();
function boxWidth(text: string, t: Type): number {
  const key = `${t.font}|${t.weight}|${t.size}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    const box = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text x="0" y="0" ${attrs(t)}>${esc(text)}</text></svg>`, { font: FONT }).getBBox();
    w = box ? box.x + box.width : 0;
    if (widths.size > 5000) widths.clear();
    widths.set(key, w);
  }
  return w;
}

/** Characters the text fonts have: Latin letters, punctuation, € and ™. Emoji and other symbols are drawn on their own. */
const SYMBOLS = /[^\u0000-\u024f\u2010-\u203a\u20ac\u2122]+/u;

/**
 * A line as pieces of plain text and symbols. In one piece, a single emoji would make the drawing library switch the
 * whole line to a font that has it.
 */
function pieces(line: string, t: Type): Array<{ text: string; type: Type; width: number }> {
  if (!SYMBOLS.test(line)) return [{ text: line, type: t, width: line ? boxWidth(line, t) : 0 }];
  return line.split(new RegExp(`(${SYMBOLS.source})`, "u")).filter(Boolean).map((text) => {
    if (SYMBOLS.test(text)) {
      const type: Type = { ...t, font: EMOJI_FONT, weight: 400 };
      return { text, type, width: boxWidth(text, type) };
    }
    // Measured between two marks, so spaces at the edges count.
    return { text, type: t, width: boxWidth(`|${text}|`, t) - boxWidth("||", t) };
  });
}

function textWidth(text: string, t: Type): number { return pieces(text, t).reduce((n, p) => n + p.width, 0); }

/** Breaks at the user's own line ends, and between words where a line would be wider than `max`. */
export function wrapText(text: string, max: number, measure: (s: string) => number): string[] {
  return text.trim().split(/\r?\n/).flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next) > max) { lines.push(line); line = word; } else line = next;
    }
    return [...lines, line];
  });
}

/** Centred lines with the first baseline placed so the block is `lines × LINE` em high. */
function textBlock(lines: string[], t: Type, cx: number, top: number, color: string, extra = ""): string {
  return lines.map((line, i) => {
    const y = (top + t.size * LINE * i + t.size * 0.94).toFixed(1);
    const parts = pieces(line, t);
    let x = cx - parts.reduce((n, p) => n + p.width, 0) / 2;
    return parts.map((p) => {
      const svg = `<text x="${x.toFixed(1)}" y="${y}" xml:space="preserve" ${attrs(p.type)} fill="${color}" ${extra}>${esc(p.text)}</text>`;
      x += p.width;
      return svg;
    }).join("");
  }).join("");
}

type Part = { w: number; h: number; svg: (cx: number, top: number) => string };

function buttonPart(label: string, t: Type, maxWidth: number, background: string, color: string): Part {
  const [padX, padY] = [t.size * 0.95, t.size * 0.5];
  const lines = wrapText(label, maxWidth - padX * 2, (s) => textWidth(s, t));
  const w = Math.max(...lines.map((l) => textWidth(l, t))) + padX * 2;
  const h = lines.length * t.size * LINE + padY * 2;
  return {
    w, h,
    svg: (cx, top) => `<rect x="${cx - w / 2}" y="${top}" width="${w}" height="${h}" rx="${Math.min(h / 2, t.size * 1.1)}" fill="${background}"/>`
      + textBlock(lines, t, cx, top + padY, color),
  };
}

function logoPart(logo: Buffer, w: number, maxH = Infinity): Part {
  const size = pngSize(logo)!;
  const scale = Math.min(w / size.width, maxH / size.height);
  const [lw, lh] = [size.width * scale, size.height * scale];
  return { w: lw, h: lh, svg: (cx, top) => `<image x="${cx - lw / 2}" y="${top}" width="${lw}" height="${lh}" href="data:image/png;base64,${logo.toString("base64")}"/>` };
}

/** Black or white, whichever reads better on the colour. */
function readable(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#000000" : "#FFFFFF";
}

function render(width: number, height: number, body: string): Buffer {
  const [w, h] = [Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height))];
  return new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`, { font: FONT }).render().asPng();
}

export type OverlayLook = Omit<Overlay, "id" | "timing" | "x" | "y">;

/** The overlay's picture for a frame size, or null when there is nothing to draw (no text, or no logo uploaded). */
export function drawOverlay(o: OverlayLook, aspect: string | undefined, logo?: Buffer): Buffer | null {
  const frame = overlayFrame(aspect);
  const color = o.color ?? "#FFFFFF";
  if (o.type === "logo") {
    if (!logo) return null;
    const part = logoPart(logo, (frame.width * o.size) / 100);
    return render(part.w, part.h, part.svg(part.w / 2, 0));
  }
  const t = typeOf(o.font, o.size);
  if (o.type === "cta") {
    if (!o.text?.trim()) return null;
    const part = buttonPart(o.text, t, frame.width * 0.86, o.background ?? "#4F46E5", color);
    return render(part.w, part.h, part.svg(part.w / 2, 0));
  }
  if (o.type === "text") {
    if (!o.text?.trim()) return null;
    const lines = wrapText(o.text, frame.width * 0.86, (s) => textWidth(s, t));
    const pad = o.size * (o.background ? 0.4 : 0.15);
    const w = Math.max(...lines.map((l) => textWidth(l, t))) + pad * 2;
    const h = lines.length * o.size * LINE + pad * (o.background ? 1.2 : 2);
    const top = (h - lines.length * o.size * LINE) / 2;
    const box = o.background ? `<rect width="${w}" height="${h}" rx="${o.size * 0.2}" fill="${o.background}"/>` : "";
    // Without a box a soft dark edge keeps the text readable on any footage.
    const edge = o.background ? "" : `stroke="#000000" stroke-opacity="0.55" stroke-width="${o.size * 0.1}" stroke-linejoin="round" paint-order="stroke"`;
    return render(w, h, box + textBlock(lines, t, w / 2, top, color, edge));
  }

  // End card: logo, headline, smaller line and button, stacked around the upper middle (Meta's buttons cover the bottom).
  const max = frame.width * 0.84;
  const gap = o.size * 0.7;
  const parts: Part[] = [];
  const text = (value: string | undefined, type: Type) => {
    if (!value?.trim()) return;
    const lines = wrapText(value, max, (s) => textWidth(s, type));
    parts.push({ w: max, h: lines.length * type.size * LINE, svg: (cx, top) => textBlock(lines, type, cx, top, color) });
  };
  if (o.showLogo && logo) parts.push(logoPart(logo, Math.min(frame.width, frame.height) * 0.42, frame.height * 0.16));
  text(o.text, t);
  text(o.subtext, { ...typeOf(o.font, Math.round(o.size * 0.55)), weight: 400 });
  const accent = o.accent ?? "#4F46E5";
  if (o.button?.trim()) parts.push(buttonPart(o.button, typeOf(o.font, Math.round(o.size * 0.62)), max, accent, readable(accent)));
  const total = parts.reduce((n, p) => n + p.h, 0) + gap * Math.max(0, parts.length - 1);
  let top = Math.max(frame.height * 0.06, frame.height * 0.43 - total / 2);
  const body = parts.map((p) => { const svg = p.svg(frame.width / 2, top); top += p.h + gap; return svg; }).join("");
  return render(frame.width, frame.height, `<rect width="${frame.width}" height="${frame.height}" fill="${o.background ?? "#0F172A"}"/>${body}`);
}

function readLogo(file = brandLogoFile()): Buffer | undefined {
  return fs.existsSync(file) ? fs.readFileSync(file) : undefined;
}

/** Throws when an overlay cannot be rendered as shown: a blocked claim, or a logo that was never uploaded. */
export function checkOverlays(meta: Pick<ProjectMetadata, "overlays">, logoFile = brandLogoFile()): void {
  for (const o of meta.overlays ?? []) {
    const text = overlayText(o);
    try { if (text) assertScriptCompliant(text); } catch (err) {
      throw new Error(`Overlay text: ${(err as Error).message.replace(/^Script blocked/, "blocked")}`);
    }
    if (o.type === "logo" && !fs.existsSync(logoFile)) throw new Error("This video has a logo overlay, but no logo is uploaded. Add one under Text & logo → Brand.");
  }
}

export type RenderedOverlay = { file: string; startMs: number; endMs: number; inMs: number; outMs: number; x: number; y: number };

/** Writes the overlay pictures of a project and returns when and where each is shown, in drawing order. */
export function prepareOverlays(meta: Pick<ProjectMetadata, "overlays" | "aspectRatio">, durationMs: number, dir: string, logoFile = brandLogoFile()): RenderedOverlay[] {
  checkOverlays(meta, logoFile);
  const logo = readLogo(logoFile);
  return overlayOrder(meta.overlays ?? []).flatMap((o, i) => {
    const span = overlaySpan(o.timing, durationMs);
    const png = span && drawOverlay(o, meta.aspectRatio, logo);
    if (!span || !png) return [];
    const file = path.join(dir, `overlay-${i}.png`);
    fs.writeFileSync(file, png);
    return [{ file, ...span, ...overlayFades(span, durationMs), x: o.type === "endcard" ? 50 : o.x, y: o.type === "endcard" ? 50 : o.y }];
  });
}
