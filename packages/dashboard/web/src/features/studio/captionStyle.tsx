import type { CSSProperties } from "react";
import type { CaptionConfig, CaptionPreset } from "@/lib/types";

/** Applies a project's own colour and background choices to a preset, as the renderer does. */
export function withOverrides(p: CaptionPreset, c: CaptionConfig | undefined): CaptionPreset {
  if (!c?.color && !c?.background) return p;
  const look = p.export && {
    ...p.export,
    ...(c.color ? { color: c.color, activeColor: undefined } : {}),
    ...(c.background ? { box: c.background === "none" ? undefined : c.background } : {}),
  };
  return { ...p, color: c.color ?? p.color, background: c.background ?? p.background, export: look };
}

/**
 * A caption preset as CSS, drawn from the same look the renderer exports (preset.export, see
 * core/src/captionExport.ts). `fontSize` is the caption size at this preview's scale, `scale` is that scale.
 */
export function captionCss(p: CaptionPreset, fontSize: number, scale = fontSize / p.fontSize): CSSProperties {
  const look = p.export;
  const box = look ? look.box : p.background;
  const hasBox = !!box && box !== "transparent" && box !== "none";
  const outline = (look?.outline ?? 0) * scale;
  const shadow = (look?.shadow ?? 0) * scale;
  return {
    fontFamily: look ? `"${look.family}", Arial, sans-serif` : p.fontFamily,
    fontWeight: look ? (look.bold ? 700 : 400) : p.fontWeight,
    fontStyle: look ? (look.italic ? "italic" : "normal") : p.fontStyle,
    fontSize: fontSize * (look?.cssScale ?? 1) * (look?.assScale ?? 1),
    color: look?.color ?? p.color,
    letterSpacing: look ? look.letterSpacingEm * fontSize : p.letterSpacing,
    lineHeight: 1.2,
    // The stroke is centred on the letter's edge and painted behind the fill, so twice the width shows the outline.
    WebkitTextStroke: outline ? `${outline * 2}px ${look!.outlineColor}` : undefined,
    paintOrder: outline ? "stroke fill" : undefined,
    textShadow: shadow ? `${shadow}px ${shadow}px 0 rgba(0,0,0,0.5)` : undefined,
    // The padding is drawn around the text without moving it, as the renderer does.
    ...(hasBox ? {
      background: box,
      boxShadow: `0 0 0 ${fontSize * 0.32}px ${box}`,
      display: "inline-block",
    } : {}),
  };
}

/** Caption words with the spoken one in the preset's highlight colour. */
export function CaptionWords({ preset, words, active }: { preset: CaptionPreset; words: string[]; active: number }) {
  const highlight = preset.export?.activeColor;
  return words.map((w, i) => (
    <span key={i} style={highlight && i === active ? { color: highlight } : undefined}>{w}{i < words.length - 1 ? " " : ""}</span>
  ));
}

export function CaptionSample({ preset, fontSize, text }: { preset: CaptionPreset; fontSize: number; text?: string }) {
  const words = (text ?? (preset.mode === "word" ? "Trading" : "Die meisten Trader scheitern")).split(" ");
  const shown = words.slice(0, preset.mode === "word" ? 1 : preset.export?.words ?? words.length);
  return <span className="text-center" style={captionCss(preset, fontSize)}><CaptionWords preset={preset} words={shown} active={0} /></span>;
}
