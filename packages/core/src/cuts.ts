import { z } from "zod";

/** Shortest cut the editor can make. */
export const MIN_CUT_MS = 300;

/** One shot of the edited video, in source time (before the export speed). */
export const Cut = z.object({
  startMs: z.number().min(0),
  endMs: z.number().positive(),
  kind: z.enum(["talking_head", "broll"]),
  /** Catalog clip file; B-roll only. */
  clip: z.string().optional(),
  /** Where in the clip the shot starts. */
  clipInMs: z.number().min(0).optional(),
});
export type Cut = z.infer<typeof Cut>;

/** Why a cut list cannot be rendered, or null. Cuts must cover the whole voice track without gaps. */
export function cutsProblem(edit: { durationMs: number; cuts: Cut[] }): string | null {
  let at = 0;
  for (const [i, c] of edit.cuts.entries()) {
    if (Math.abs(c.startMs - at) > 1) return `Cut ${i + 1} does not start where the one before it ends`;
    if (c.endMs - c.startMs < 1) return `Cut ${i + 1} has no length`;
    if (c.kind === "broll" && !c.clip) return `Cut ${i + 1} has no clip`;
    at = c.endMs;
  }
  return Math.abs(at - edit.durationMs) > 1 ? "The cuts do not end with the voice" : null;
}

/** The cuts as edited by hand. They belong to one voice track: a voice of another length needs new cuts. */
export const CutEdit = z.object({
  durationMs: z.number().positive(),
  cuts: z.array(Cut).min(1).max(300),
}).superRefine((edit, ctx) => {
  const problem = cutsProblem(edit);
  if (problem) ctx.addIssue({ code: "custom", message: problem });
});
export type CutEdit = z.infer<typeof CutEdit>;
