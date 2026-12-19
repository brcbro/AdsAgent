import { MAX_HOOKS, ProjectMetadata } from "@ai-ads/core";
import { endsSentence, validHookText } from "./timing.js";

/** "Hook A", "Hook B", … — A is the project's own hook. */
export const hookLabel = (index: number) => `Hook ${String.fromCharCode(65 + index)}`;

const squash = (s: string) => s.trim().replace(/\s+/g, " ");

/**
 * The script split into hook and body: at the end of the saved hook when the script still starts with it,
 * otherwise at the end of the first sentence (the same rule the renderer and the editor use).
 */
export function splitScript(scriptDe: string, hookDe?: string): { hook: string; body: string } {
  const script = squash(scriptDe);
  const saved = validHookText(script, hookDe);
  if (saved) return { hook: saved, body: script.slice(saved.length).trim() };
  const tokens = script.split(" ");
  const i = tokens.findIndex((t, k) => endsSentence(t, tokens[k + 1]));
  if (i < 0) return { hook: script, body: "" };
  return { hook: tokens.slice(0, i + 1).join(" "), body: tokens.slice(i + 1).join(" ") };
}

export const variantId = (parentId: string, index: number) => `${parentId}_h${String.fromCharCode(97 + index)}`;

/** The hooks of a project in order: its own hook first, then the non-empty alternatives (at most MAX_HOOKS). */
export function projectHooks(meta: Pick<ProjectMetadata, "scriptDe" | "hookDe" | "hookVariants">): string[] {
  const { hook } = splitScript(meta.scriptDe, meta.hookDe);
  const extra = (meta.hookVariants ?? []).map(squash).filter(Boolean);
  return [hook, ...extra].slice(0, MAX_HOOKS);
}

/**
 * One project per alternative hook: same body, strategy, format, presenter, captions, music and B-roll
 * choices; its own script (hook + body) and hook. Settings that belong to one render (status, output,
 * the music start point) are not copied. Existing variant projects keep their creation date.
 */
export function buildHookVariants(
  parent: ProjectMetadata,
  existing: (id: string) => ProjectMetadata | null = () => null,
  now = new Date().toISOString(),
): ProjectMetadata[] {
  const { body } = splitScript(parent.scriptDe, parent.hookDe);
  if (!body) throw new Error("The script has no body after the hook. Write the body first, then add hooks.");
  const hooks = projectHooks(parent);
  return hooks.slice(1).map((hook, i) => {
    const index = i + 1;
    const id = variantId(parent.id, index);
    const label = hookLabel(index);
    const {
      status: _s, error: _e, outputFile: _o, createdAt: _c, updatedAt: _u, hookVariants: _h, variantOf: _v, variantLabel: _l,
      approval: _a, renderedAt: _r, renderedWith: _w, edit: _cuts, captionText: _captions,
      ...shared
    } = parent;
    return ProjectMetadata.parse({
      ...shared,
      id,
      title: `${parent.title.replace(/\s+·\s+Hook [A-Z]$/, "")} · ${label}`,
      scriptDe: `${hook} ${body}`,
      hookDe: hook,
      variantOf: parent.id,
      variantLabel: label,
      music: parent.music ? { ...parent.music, startOffsetMs: undefined } : undefined,
      status: "draft",
      createdAt: existing(id)?.createdAt ?? now,
      updatedAt: now,
    });
  });
}
