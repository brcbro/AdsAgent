/*
 * Reads what an ad tests out of its name, so hook variants of one idea can be compared side by side.
 * Pure and import-free. Two conventions are understood:
 *   "Batch #004 Ad 24_Hook B_Creator 2 Hook + Voice Over/B-Roll_FreiheitStatus_ErsteWoche"
 *   "{projectId}_h1_c2_9x16"
 * Any other name is its own concept, so nothing is ever grouped by guesswork.
 */
export interface CreativeName {
  /** Ads with the same key test the same idea. */
  key: string;
  /** Short label of the idea: "Ad 24 · Erste Woche". */
  concept: string;
  /** The variant within it: "A", "B", "h1 c2". */
  hook?: string;
  batch?: string;
  presenter?: string;
  theme?: string;
}

const spaced = (s: string) => s.replace(/([a-zäöüß])([A-ZÄÖÜ])/g, "$1 $2").replace(/\s+/g, " ").trim();

export function parseCreativeName(raw: string): CreativeName {
  const name = raw.replace(/\s*[-–]\s*(copy|kopie)(\s*\d+)?\s*$/i, "").trim();
  const batch = name.match(/^(Batch\s*#?\s*\d+)[\s_]+Ad\s*(\d+)[\s_]+Hook\s*([A-Z0-9]+)(?:_(.*))?$/i);
  if (batch) {
    const rest = (batch[4] ?? "").split("_").map((s) => s.trim()).filter(Boolean);
    const presenter = rest[0]?.match(/^(Creator\s*\d+(?:\s+(?!Hook\b)[\p{L}-]+)?)/iu)?.[1];
    const themed = presenter ? rest.slice(1) : rest;
    const title = themed[1] ?? themed[0];
    return {
      key: `${batch[1].replace(/\s+/g, "").toLowerCase()}:ad${Number(batch[2])}`,
      concept: `Ad ${Number(batch[2])}${title ? ` · ${spaced(title)}` : ""}`,
      hook: batch[3].toUpperCase(), batch: batch[1].replace(/\s+/g, " "), presenter, theme: themed[0] ? spaced(themed[0]) : undefined,
    };
  }
  const own = name.match(/^(.+?)_(h\d+(?:_c\d+)?)(?:_\d+x\d+)?$/i);
  if (own) return { key: own[1].toLowerCase(), concept: own[1], hook: own[2].replace("_", " ").toLowerCase() };
  return { key: name.toLowerCase(), concept: name };
}
