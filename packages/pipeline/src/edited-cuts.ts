import fs from "node:fs";
import path from "node:path";
import { isVoiceoverFormat, type Beat, type ProjectMetadata } from "@ai-ads/core";
import { loadBrollCatalog } from "./broll.js";

type CatalogFile = { file: string };
/** Last part of a path written on any machine. */
const baseName = (file: string) => file.split(/[\\/]/).at(-1)!;

/**
 * The project's hand-edited cuts as render beats. Returns undefined when there are none, or when they no longer
 * fit (another voice length, or presenter shots in a video without a presenter): then the cuts are planned again.
 * Clips are taken from the Library only; one that moved to another category is found by name, a removed one is an error.
 */
export function editedBeats(
  meta: Pick<ProjectMetadata, "edit" | "videoFormat">,
  durationMs: number | undefined,
  catalog: CatalogFile[] = loadBrollCatalog(),
  exists: (file: string) => boolean = fs.existsSync,
): Beat[] | undefined {
  const edit = meta.edit;
  if (!edit?.cuts.length) return undefined;
  if (durationMs !== undefined && Math.abs(edit.durationMs - durationMs) > 100) return undefined;
  if (isVoiceoverFormat(meta) && edit.cuts.some((c) => c.kind === "talking_head")) return undefined;
  return edit.cuts.map((c, i) => {
    const last = i === edit.cuts.length - 1;
    const beat: Beat = { startMs: c.startMs, endMs: last ? durationMs ?? c.endMs : c.endMs, kind: c.kind };
    if (c.kind !== "broll") return beat;
    const entry = catalog.find((e) => e.file === c.clip) ?? catalog.find((e) => baseName(e.file) === baseName(c.clip ?? ""));
    if (!entry || !exists(entry.file)) {
      throw new Error(`Cut ${i + 1} uses a clip that is no longer in the Library (${path.basename(baseName(c.clip ?? ""))}). Choose another clip for it.`);
    }
    return { ...beat, clipPath: entry.file, clipInMs: c.clipInMs ?? 0 };
  });
}
