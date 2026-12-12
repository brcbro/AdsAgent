import { createHash } from "node:crypto";
import type { Beat, WordTimestamp } from "@ai-ads/core";
import { loadBrollCatalog } from "./broll.js";

export type BrollCatalogEntry = {
  file: string;
  name: string;
  preview: string;
  category: string;
  tags?: string[];
  sourceFolder?: string;
  /** How `category` was decided; missing means the clip was hand-sorted into its folder. */
  source?: "folder" | "classifier" | "human";
  /** Classifier confidence 0–1 (1 for a human decision). */
  confidence?: number;
  /** Set when the classifier was unsure or could not place the clip; a person confirms it in the Library. */
  needsReview?: boolean;
  classifiedAt?: string;
  /** One-line description of the footage from the vision pass; searchable. */
  description?: string;
  addedAt?: string;
};

/**
 * The categories the agent plans shots with; folder names under data/broll/clips/. The first four are the
 * original trading library; the rest cover clients outside trading (serious, everyday footage).
 */
export const BROLL_CATEGORIES = [
  "Trading", "Lifestyle", "Deep Work", "Community",
  "Business", "Office", "Family", "Daily Life", "Health",
] as const;

/** A category counts as confirmed unless the classifier flagged it or could not place the clip. */
export function isConfirmedCategory(entry: Pick<BrollCatalogEntry, "category" | "needsReview">): boolean {
  return !!entry.category && entry.category !== "Other" && entry.category !== "Unsorted" && !entry.needsReview;
}

/** Map ~/Downloads/B-Roll subfolder names to internal categories. */
export function categoryFromPath(clipPath: string): string {
  const p = clipPath.toLowerCase().replace(/\\/g, "/");
  if (p.includes("trading content") || p.includes("/trading")) return "Trading";
  if (p.includes("lifestyle") || p.includes("freiheit")) return "Lifestyle";
  if (p.includes("deep work") || p.includes("fokus")) return "Deep Work";
  if (p.includes("interaktion") || p.includes("community")) return "Community";
  if (p.includes("/business/") || p.includes("/business ")) return "Business";
  if (p.includes("/office/") || p.includes("/büro/") || p.includes("/buero/")) return "Office";
  if (p.includes("/family/") || p.includes("/familie/")) return "Family";
  if (p.includes("/daily life/") || p.includes("/alltag/")) return "Daily Life";
  if (p.includes("/health/") || p.includes("/gesundheit/")) return "Health";
  return inferCategoryFromName(pathBasename(clipPath));
}

function inferCategoryFromName(name: string): string {
  const n = name.toLowerCase();
  if (/trad|chart|forex|stock|crypto|bitcoin|market|trader|candle|screen|monitor|portfolio|invest/.test(n)) {
    return "Trading";
  }
  if (/lifestyle|travel|luxury|pool|car|freedom|freiheit|yacht|jet|beach|city.?view/.test(n)) {
    return "Lifestyle";
  }
  if (/phone|smartphone|social|community|meeting|team|interakt|gestik|explain/.test(n)) {
    return "Community";
  }
  if (/laptop|keyboard|typing|focus|work|office|macbook|desk|study|learn|notiz|konzen/.test(n)) {
    return "Deep Work";
  }
  if (/business|handshake|boardroom|presentation|client|negotiat|suit|ceo|startup|warehouse|factory/.test(n)) return "Business";
  if (/family|familie|child|kids|kinder|parent|eltern|mother|father|baby|grandma|grandpa/.test(n)) return "Family";
  if (/health|doctor|arzt|clinic|nurse|patient|hospital|medical|therapy|physio|yoga|wellness|fitness|running|pharmacy/.test(n)) return "Health";
  if (/kitchen|cooking|breakfast|coffee|grocery|shopping|walk|commute|street|morning|home|garden|alltag|everyday/.test(n)) return "Daily Life";
  return "Other";
}

const THEME_KEYWORDS: Array<{ re: RegExp; categories: string[]; weight: number }> = [
  { re: /trading|trade|markt|börse|aktie|chart|forex|krypto|bitcoin|portfolio|invest|verlust|gewinn|strategie|setup|signal|risiko|kapital|geld verdienen|handeln|position|trend|candle|screen|monitor|analyse|technisch|fundamental/i, categories: ["Trading", "Deep Work"], weight: 3 },
  { re: /psychologie|emotion|angst|gier|disziplin|mental|kopf|selbst|motivation|vertrauen|stress|fokus|kontrolle|regel|plan|system|methode|training|lernen|professionell|struktur|schritt/i, categories: ["Deep Work", "Community"], weight: 2 },
  { re: /lifestyle|freiheit|frei|reisen|luxus|leben|traum|erfolg|unabhängig|überall|remote|flexibel|zeit|balance|genug|start|heute|morgen|zukunft/i, categories: ["Lifestyle", "Deep Work"], weight: 2 },
  { re: /community|team|gruppe|menschen|interaktion|gespräch|support|netzwerk|zusammen|melde|anmelden|link|bio|programm|kurs|coaching|mentor/i, categories: ["Community", "Deep Work"], weight: 2 },
  { re: /laptop|computer|tastatur|tipper|schreib|arbeit|büro|desk|home.?office|screen time|arbeiten/i, categories: ["Deep Work", "Trading"], weight: 1.5 },
  { re: /smartphone|handy|phone|scroll|social|app|notification/i, categories: ["Community", "Lifestyle"], weight: 1.5 },
  // English briefs and strategies for the original four.
  { re: /\b(stocks?|markets?|investing|investors?|traders?|crypto|portfolio|finance|financial|money|wealth|profit|loss)\b/i, categories: ["Trading", "Business"], weight: 2 },
  { re: /\b(freedom|travel|luxury|lifestyle|dream|success|independen\w*)\b/i, categories: ["Lifestyle"], weight: 2 },
  { re: /\b(discipline|mindset|focus|routine|learn\w*|study|course|education|skills?)\b/i, categories: ["Deep Work", "Office"], weight: 1.5 },
  { re: /\b(community|together|support|network|people|coaching|mentor\w*)\b/i, categories: ["Community", "Family"], weight: 1.5 },
  // Clients outside trading: serious, everyday footage.
  { re: /unternehm|firma|geschäft|kunde|kunden|umsatz|vertrieb|verkauf|b2b|präsentation|wachstum|führung|mittelstand|dienstleist|beratung|\b(business|company|companies|clients?|customers?|sales|revenue|growth|leadership|manager|consult\w*|enterprise|b2b|services?)\b/i, categories: ["Business", "Office"], weight: 3 },
  { re: /büro|arbeitsplatz|kolleg|schreibtisch|meeting|besprechung|mitarbeiter|\b(office|workplace|colleagues?|employees?|staff|meetings?|desk|team)\b/i, categories: ["Office", "Business"], weight: 2.5 },
  { re: /familie|kinder|\bkind\b|eltern|mutter|vater|mama|papa|oma|opa|zuhause|zu hause|enkel|\b(family|families|kids|children|parents?|mother|father|mom|dad|home|grandparents?|baby|babies)\b/i, categories: ["Family", "Daily Life"], weight: 3 },
  { re: /alltag|frühstück|kochen|einkauf|haushalt|spaziergang|kaffee|feierabend|wochenende|\b(everyday|daily|routine|breakfast|cooking|groceries|household|coffee|weekend|commute|neighbou?rhood)\b/i, categories: ["Daily Life", "Family"], weight: 2.5 },
  { re: /gesundheit|gesund|ärzt|arzt|klinik|praxis|pflege|therapie|schmerz|körper|ernährung|schlaf|wohlbefinden|medizin|patient|apotheke|vorsorge|rücken|\b(health|healthy|healthcare|doctors?|clinic|nurse|care|therapy|pain|body|nutrition|sleep|wellness|wellbeing|medical|medicine|patients?|pharmacy|fitness|physio\w*)\b/i, categories: ["Health", "Daily Life"], weight: 3 },
];

function pathBasename(p: string): string {
  // avoid importing path in hot loop — use last segment
  const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  return i >= 0 ? p.slice(i + 1) : p;
}

export function tagsFromName(name: string): string[] {
  return name
    .replace(/\.(mp4|mov|webm)$/i, "")
    .split(/[^a-zA-Z0-9]+/)
    .filter((t) => t.length > 2)
    .map((t) => t.toLowerCase());
}

export function enrichCatalogEntry(raw: BrollCatalogEntry): BrollCatalogEntry {
  const category = raw.category && raw.category !== "Other" ? raw.category : categoryFromPath(raw.file);
  const tags = raw.tags?.length ? raw.tags : tagsFromName(raw.name);
  return { ...raw, category, tags };
}

/** Category scores for a piece of text. With `fallback` false, text that matches nothing scores nothing. */
export function preferredCategories(text: string, fallback = true): Map<string, number> {
  const scores = new Map<string, number>();
  for (const { re, categories, weight } of THEME_KEYWORDS) {
    if (re.test(text)) {
      for (const cat of categories) {
        scores.set(cat, (scores.get(cat) ?? 0) + weight);
      }
    }
  }
  if (scores.size === 0 && fallback) scores.set("Deep Work", 1);
  return scores;
}

/** The project's creative strategy as the matcher uses it. */
export type BrollStrategy = {
  /** Concept, client and audience in one string; biases every cut toward the idea of the ad. */
  text?: string;
  /** Library categories to draw from; empty means all. */
  categories?: string[];
};

const STOP_WORDS = new Set(["about", "their", "there", "these", "those", "which", "would", "could", "should", "unser", "unsere", "einer", "einen", "eines", "diese", "dieser", "dieses", "nicht", "werden", "wurde", "haben", "keine", "durch", "immer", "schon", "where", "while", "other"]);
/** Content words of a text (lowercase, 5+ letters, no stop words), for matching against tags and descriptions. */
function contentWords(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 4 && !STOP_WORDS.has(w)))];
}

function scoreClip(entry: BrollCatalogEntry, query: string, catScores: Map<string, number>, strategyWords: string[] = []): number {
  const q = query.toLowerCase();
  const qWords = q.split(/\s+/);
  const tags = entry.tags ?? tagsFromName(entry.name);
  let score = catScores.get(entry.category) ?? 0;

  for (const tag of tags) {
    if (q.includes(tag) || tag.length > 4 && qWords.some((w) => w.includes(tag) || tag.includes(w))) {
      score += 2;
    }
  }

  const name = entry.name.toLowerCase();
  for (const word of qWords.filter((w) => w.length > 4)) {
    if (name.includes(word)) score += 1.5;
  }

  // The vision pass's one-line description: what is actually in the shot.
  const description = entry.description?.toLowerCase() ?? "";
  if (description) {
    let hits = 0;
    for (const word of contentWords(q)) if (description.includes(word)) hits++;
    score += Math.min(3, hits);
  }

  // The concept of the whole ad, weaker than the words spoken over this cut.
  if (strategyWords.length) {
    const haystack = `${tags.join(" ")} ${name} ${description}`;
    let hits = 0;
    for (const word of strategyWords) if (haystack.includes(word)) hits++;
    score += Math.min(2, hits * 0.5);
  }

  return score;
}

/** Category scores for one cut: the words spoken over it, plus the strategy's standing bias. */
function beatCategories(query: string, strategyScores: Map<string, number>): Map<string, number> {
  const scores = preferredCategories(query, strategyScores.size === 0);
  for (const [cat, weight] of strategyScores) scores.set(cat, (scores.get(cat) ?? 0) + weight);
  return scores;
}

/**
 * The catalog limited to the strategy's categories. An empty result (nothing filed there yet) falls back to
 * the whole catalog, so a video still gets B-roll; the log says so.
 */
export function limitToCategories(catalog: BrollCatalogEntry[], categories: string[] | undefined, log?: (msg: string) => void): BrollCatalogEntry[] {
  if (!categories?.length) return catalog;
  const wanted = new Set(categories.map((c) => c.toLowerCase()));
  const limited = catalog.filter((c) => wanted.has(enrichCatalogEntry(c).category.toLowerCase()));
  if (!limited.length) {
    log?.(`No B-roll clips in ${categories.join(", ")} yet: using the whole library`);
    return catalog;
  }
  return limited;
}

/** Words spoken during [startMs, endMs). Falls back to proportional script slice. */
export function scriptTextForBeat(
  words: WordTimestamp[] | undefined,
  scriptDe: string,
  startMs: number,
  endMs: number,
  durationMs: number,
): string {
  if (words?.length) {
    const slice = words.filter((w) => w.startMs < endMs && w.endMs > startMs).map((w) => w.word);
    if (slice.length) return slice.join(" ");
  }
  const ratioStart = startMs / Math.max(durationMs, 1);
  const ratioEnd = endMs / Math.max(durationMs, 1);
  const tokens = scriptDe.split(/\s+/);
  const i0 = Math.floor(ratioStart * tokens.length);
  const i1 = Math.ceil(ratioEnd * tokens.length);
  return tokens.slice(i0, i1).join(" ");
}

export function pickClip(
  query: string,
  catalog: BrollCatalogEntry[],
  used: Set<string>,
  adId: string,
  beatIndex: number,
  strategy: BrollStrategy = {},
): BrollCatalogEntry | null {
  const enriched = catalog.map(enrichCatalogEntry);
  const strategyScores = preferredCategories(strategy.text ?? "", false);
  const strategyWords = contentWords(strategy.text ?? "");
  const catScores = beatCategories(query, strategyScores);
  const ranked = enriched
    .map((e) => ({ e, score: scoreClip(e, query, catScores, strategyWords) }))
    .sort((a, b) => b.score - a.score);

  const hash = createHash("md5").update(`${adId}:${beatIndex}:${query}`).digest();
  const offset = hash.readUInt16BE(0);

  const unused = ranked.filter(({ e }) => !used.has(e.file));
  const candidates = unused.length ? unused : ranked;
  if (!candidates.length) return null;
  const bestScore = candidates[0].score;
  const best = candidates.filter(({ score }) => score === bestScore);
  return best[offset % best.length].e;
}

export type BrollChoices = {
  /** Clip files that must be used; each goes to the B-roll beat whose words match it best. */
  pinned?: string[];
  /** Clip files that must never be used. */
  excluded?: string[];
  /** Catalog override for tests; defaults to data/broll/catalog.json. */
  catalog?: BrollCatalogEntry[];
  /** The project's creative strategy: a standing bias, and the categories to draw from. */
  strategy?: BrollStrategy;
  log?: (msg: string) => void;
  /** Replaces the ad id for tie-breaks and clip start points (hook variants share their original's). */
  seed?: string;
};

/** A clip start point (0–2.5 s) that depends only on the seed, the words spoken and the clip. */
export function seededClipIn(seed: string, query: string, file: string): number {
  return createHash("md5").update(`${seed}:${query}:${file}`).digest().readUInt16BE(0) % 2500;
}

/** Assign clipPath + query on each broll beat from script context. */
export function assignSemanticBroll(
  beats: Beat[],
  words: WordTimestamp[] | undefined,
  scriptDe: string,
  adId: string,
  durationMs: number,
  choices: BrollChoices = {},
): Beat[] {
  const excluded = new Set(choices.excluded ?? []);
  const available = (choices.catalog ?? (loadBrollCatalog() as BrollCatalogEntry[])).filter((c) => !excluded.has(c.file));
  const strategy = choices.strategy ?? {};
  // Pinned clips are the user's explicit choice and stay usable even outside the strategy's categories.
  const catalog = limitToCategories(available, strategy.categories, choices.log);
  if (!catalog.length) return beats;
  const strategyScores = preferredCategories(strategy.text ?? "", false);
  const strategyWords = contentWords(strategy.text ?? "");

  const queries = beats.map((beat) =>
    beat.kind === "broll" ? scriptTextForBeat(words, scriptDe, beat.startMs, beat.endMs, durationMs) : "");
  const brollIndexes = beats.flatMap((b, i) => (b.kind === "broll" ? [i] : []));

  // Pinned clips first: each takes the free beat it scores highest on (earliest beat on ties).
  const assigned = new Map<number, BrollCatalogEntry>();
  const pinned = (choices.pinned ?? [])
    .map((file) => available.find((c) => c.file === file))
    .filter((c): c is BrollCatalogEntry => !!c);
  for (const clip of pinned.slice(0, brollIndexes.length)) {
    const entry = enrichCatalogEntry(clip);
    let best = -1;
    let bestScore = -Infinity;
    for (const i of brollIndexes) {
      if (assigned.has(i)) continue;
      const score = scoreClip(entry, queries[i], beatCategories(queries[i], strategyScores), strategyWords);
      if (score > bestScore) { best = i; bestScore = score; }
    }
    if (best >= 0) assigned.set(best, clip);
  }

  const used = new Set([...assigned.values()].map((c) => c.file));
  let brollIdx = 0;

  return beats.map((beat, i) => {
    if (beat.kind !== "broll") return beat;
    const query = queries[i];
    const pick = assigned.get(i) ?? pickClip(query, catalog, used, choices.seed ?? adId, brollIdx, strategy);
    brollIdx++;
    if (!pick) return beat;
    used.add(pick.file);
    return {
      ...beat,
      query,
      clipPath: pick.file,
      // Seeded: a hook variant cuts into the same moment of each clip as its original.
      clipInMs: choices.seed ? seededClipIn(choices.seed, query, pick.file) : beat.clipInMs ?? Math.floor(Math.random() * 2500),
    };
  });
}
