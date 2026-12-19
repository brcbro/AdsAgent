/*
 * The typefaces that ship with the app (core/assets/fonts, SIL Open Font License), so text looks the same on every
 * computer and server. Styles keep the familiar names; Arimo, Gelasio and Archivo Black have the same letter widths as
 * the fonts they stand in for. No imports: the renderer and the browser both use this file.
 */
export interface FontFace {
  /** Family name inside the font file. */
  family: string;
  /** (ascent + descent) / em: how the caption renderer sizes a font. */
  line: number;
  /** Already heavy, with a single weight. */
  heavy?: boolean;
  /** Brings the letters to the height of the font it stands in for. */
  scale?: number;
}

export const FONT_FACES = {
  Arial: { family: "Arimo", line: 1.1172 },
  "Arial Black": { family: "Archivo Black", line: 1.411, heavy: true },
  Impact: { family: "Anton", line: 1.3101, heavy: true, scale: 0.92 },
  Georgia: { family: "Gelasio", line: 1.1362 },
  Poppins: { family: "Poppins", line: 1.23 },
} as const satisfies Record<string, FontFace>;
export type FontName = keyof typeof FONT_FACES;

export function fontFace(name: string | undefined): FontFace {
  return FONT_FACES[(name ?? "Arial") as FontName] ?? FONT_FACES.Arial;
}
