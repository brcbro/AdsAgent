import type { Project, ProjectDraft } from "@/lib/types";

const LABELS: Array<[string, Array<keyof ProjectDraft>]> = [
  ["format", ["videoFormat", "aspectRatio"]],
  ["length", ["sequence"]],
  ["script", ["scriptDe", "hookDe"]],
  ["presenter", ["avatar", "avatarZoom", "avatarUntil", "introMs", "fullAvatar"]],
  ["cuts", ["edit"]],
  ["captions", ["captions", "captionText"]],
  ["overlays", ["overlays"]],
  ["music", ["music"]],
  ["B-roll", ["brollCutMs", "brollMinClipMs", "brollPinned", "brollExcluded", "creativeStrategy"]],
  ["finishing", ["outputSpeed", "finish"]],
];

/** Same value, ignoring key order and fields that are unset or empty lists. */
function same(a: unknown, b: unknown): boolean {
  const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
  if (empty(a) && empty(b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return a === b;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}

/** What was edited since the video on screen was rendered. Empty when that is not known (renders from before it was recorded). */
export function changesSinceRender(project: Project, draft: ProjectDraft | null): string[] {
  const made = project.renderedWith;
  if (project.status !== "done" || !made || !draft) return [];
  // The script of an imported video is only a transcript; it changes nothing in the picture.
  const labels = project.imported ? LABELS.filter(([label]) => label !== "script") : LABELS;
  const differs = (field: keyof ProjectDraft) => {
    if (field === "videoFormat") return (made.videoFormat ?? "avatar_broll") !== (draft.videoFormat ?? "avatar_broll");
    // Fields older versions did not record cannot be compared.
    if (!(field in made) && (field === "brollMinClipMs" || field === "finish" || field === "avatarZoom")) return "avatarZoom" in made && !same(undefined, draft[field]);
    return !same(made[field], draft[field]);
  };
  return labels.filter(([, fields]) => fields.some(differs)).map(([label]) => label);
}

/** The video shows a presenter, but the settings now say "B-roll + voiceover": the next render would drop them. */
export function losesPresenter(project: Project | undefined, draft: ProjectDraft | null): boolean {
  return !!project?.renderHasPresenter && project.status === "done" && draft?.videoFormat === "broll_voiceover";
}
