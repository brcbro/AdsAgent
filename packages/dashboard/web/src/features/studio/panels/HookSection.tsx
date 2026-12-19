import { useEffect, useState } from "react";
import { Copy, Plus, X } from "lucide-react";
import { spokenSeconds } from "@/lib/format";
import { MAX_HOOKS } from "@/lib/types";
import { Button, IconButton } from "@/components/ui/button";
import { DisabledReason } from "@/components/ui/button";
import { Hint, Label, Section, Textarea } from "@/components/ui/primitives";

const hookLetter = (i: number) => String.fromCharCode(65 + i);

export type HookParts = { hook: string; rest: string };

const NEVER_ENDS = /^(?:(?:[a-zäöü]\.)+[a-zäöü]|ca|bzw|ggf|evtl|inkl|exkl|max|min|vgl|sog|bspw|ggü|vs|nr|dr|prof|mr|mrs|ms|st|tel|str)\.["»“”']?$/i;
const MAYBE_ENDS = /^(?:usw|etc)\.["»“”']?$/i;
const GERMAN_MONTH = /^(?:januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)/i;

/** True when `word` closes a sentence; "z.B.", "Dr." and "am 3. Mai" do not. Same rule as endsSentence in packages/pipeline/src/timing.ts. */
function endsSentence(word: string, next?: string): boolean {
  if (!/[.!?…]["»“”']?$/.test(word)) return false;
  if (!/\.["»“”']?$/.test(word) || /[!?…]/.test(word)) return true;
  if (NEVER_ENDS.test(word)) return false;
  if (MAYBE_ENDS.test(word)) return !next || /^["»“”']?[A-ZÄÖÜ]/.test(next);
  if (/^\d+\.["»“”']?$/.test(word) && next) return !(GERMAN_MONTH.test(next) || /^[a-zäöüß]/.test(next));
  return true;
}

const squash = (s: string) => s.trim().replace(/\s+/g, " ");

/** The saved hook, if the script still starts with it (the script may have been edited elsewhere since). */
export const keepHook = (script: string, hook: string | undefined) => (hook && squash(script).startsWith(squash(hook)) ? hook : "");

/**
 * Splits the script into hook and body: at the end of the saved hook when there is one, otherwise where the
 * first sentence ends — the same rule the renderer uses (packages/pipeline/src/timing.ts hookEnd).
 */
export function splitHook(script: string, savedHook?: string): HookParts {
  const tokens = [...script.matchAll(/\S+/g)];
  const saved = keepHook(script, savedHook);
  const count = saved ? squash(saved).split(" ").length : 0;
  const i = count ? count - 1 : tokens.findIndex((t, k) => endsSentence(t[0], tokens[k + 1]?.[0]));
  if (i < 0 || i >= tokens.length) return { hook: script.trim(), rest: "" };
  const end = tokens[i].index! + tokens[i][0].length;
  return { hook: script.slice(0, end).trim(), rest: script.slice(end).trim() };
}

/** Deterministic, so the boxes can tell their own edits from changes made elsewhere. */
export const joinHook = (hook: string, rest: string) => (rest.trim() ? `${hook.replace(/\s+$/, "")} ${rest.trim()}` : hook);

/**
 * Hook and body as the user wrote them. Kept as local state while typing: an unfinished hook has
 * no full stop yet, so re-splitting the script would swallow the body. Only an outside change to
 * the script (main editor, history, versions) resyncs the parts.
 */
export function useHookParts(script: string, savedHook: string | undefined, setScript: (script: string, hook: string) => void) {
  const [parts, setParts] = useState(() => splitHook(script, savedHook));
  useEffect(() => {
    if (joinHook(parts.hook, parts.rest) !== script) setParts(splitHook(script, savedHook));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [script]);
  // The hook is saved with the script, so the renderer hands over exactly where the boxes do.
  const edit = (next: HookParts) => { setParts(next); setScript(joinHook(next.hook, next.rest), next.hook.trim()); };
  return [parts, edit] as const;
}

/**
 * The hook is the start of the script; the presenter says it on screen and B-roll takes over after it. Other hooks
 * share the rest of the script: each gets its own video.
 */
export function HookSection({ parts, onChange, speed, variants, onVariantsChange, voiceover, isVariant, create }: {
  parts: HookParts; onChange: (p: HookParts) => void; speed: number;
  variants: string[]; onVariantsChange: (v: string[]) => void; voiceover?: boolean; isVariant?: boolean;
  create: { label: string; reason: string | null; loading: boolean; run: () => void };
}) {
  const { hook, rest } = parts;
  const [editing, setEditing] = useState(false);
  const setVariant = (i: number, text: string) => onVariantsChange(variants.map((v, k) => (k === i ? text.replace(/\s*\n\s*/g, " ") : v)));
  return (
    <>
      <Section
        title="Hook"
        description={voiceover ? "The first words people hear." : "The first words. The presenter says them on screen, then B-roll takes over."}
        actions={<Button size="sm" variant="ghost" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? "Done" : "Change hook"}</Button>}
      >
        {editing ? (
          <>
            <div>
              <Label htmlFor="hook-text" hint={hook.trim() ? `about ${spokenSeconds(hook, speed).toFixed(1)} s` : undefined}>Hook</Label>
              <Textarea id="hook-text" lang="de" rows={2} spellCheck={false} value={hook} placeholder="Erster Satz: der Hook."
                onChange={(e) => onChange({ hook: e.target.value.replace(/\s*\n\s*/g, " "), rest })} />
            </div>
            <div>
              <Label htmlFor="rest-text" hint={rest.trim() ? `about ${spokenSeconds(rest, speed).toFixed(1)} s` : undefined}>After the hook</Label>
              <Textarea id="rest-text" lang="de" rows={4} spellCheck={false} value={rest} placeholder="Der Rest des Skripts." onChange={(e) => onChange({ hook, rest: e.target.value })} />
            </div>
            <Hint>Move words between the two boxes to change where the hook ends.</Hint>
          </>
        ) : (
          <blockquote className="border-l-2 border-accent pl-3 text-sm text-fg" lang="de" data-testid="hook-quote">
            {hook || "—"} <span className="tabular text-xs whitespace-nowrap text-fg-muted">about {spokenSeconds(hook, speed).toFixed(1)} s</span>
          </blockquote>
        )}
      </Section>

      <Section title="Test other hooks" description={isVariant ? undefined : "Same video, different opening. Each hook becomes its own video."}>
        {isVariant && <Hint>This video is already a hook test. Add or change hooks on the original video.</Hint>}
        {variants.map((v, i) => (
          <div key={i} className="flex items-start gap-1.5">
            <div className="min-w-0 flex-1">
              <Label htmlFor={`hook-variant-${i}`} hint={v.trim() ? `about ${spokenSeconds(v, speed).toFixed(1)} s` : undefined}>Hook {hookLetter(i + 1)}</Label>
              <Textarea id={`hook-variant-${i}`} lang="de" rows={2} spellCheck={false} value={v} maxLength={400} placeholder="Ein anderer Hook für denselben Rest."
                onChange={(e) => setVariant(i, e.target.value)} />
            </div>
            <IconButton label={`Remove hook ${hookLetter(i + 1)}`} size="icon-sm" className="mt-6" onClick={() => onVariantsChange(variants.filter((_, k) => k !== i))}><X /></IconButton>
          </div>
        ))}
        {!isVariant && variants.length < MAX_HOOKS - 1 && (
          <Button size="sm" variant="secondary" className="w-full" onClick={() => onVariantsChange([...variants, ""])}>
            <Plus /> Add hook {hookLetter(variants.length + 1)}
          </Button>
        )}
        {!isVariant && variants.some((v) => v.trim()) && (
          <DisabledReason reason={create.reason} className="w-full">
            <Button variant="secondary" className="w-full" disabled={!!create.reason} loading={create.loading} onClick={create.run}><Copy /> {create.label}</Button>
          </DisabledReason>
        )}
      </Section>
    </>
  );
}
