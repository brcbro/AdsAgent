import { useEffect, useState } from "react";
import { spokenSeconds } from "@/lib/format";
import { Hint, Label, Section, Textarea } from "@/components/ui/primitives";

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

/** Hook = what the presenter says on screen; the body plays over B-roll in the same HeyGen voice. */
export function HookSection({ parts, onChange, speed }: { parts: HookParts; onChange: (p: HookParts) => void; speed: number }) {
  const { hook, rest } = parts;
  return (
    <Section title="Hook and B-roll" description="The presenter is on screen for the hook. When it ends, B-roll takes over while the same HeyGen voice speaks the body.">
      <div>
        <Label htmlFor="hook-text" hint={hook.trim() ? `≈ ${spokenSeconds(hook, speed).toFixed(1)} s` : undefined}>Hook — presenter on screen</Label>
        <Textarea
          id="hook-text"
          lang="de"
          rows={2}
          spellCheck={false}
          value={hook}
          placeholder="Erster Satz: der Hook, den der Presenter spricht."
          onChange={(e) => onChange({ hook: e.target.value.replace(/\s*\n\s*/g, " "), rest })}
        />
        <Hint>The presenter hands over to B-roll right after the last word of the hook, in the pause of the real HeyGen voice.</Hint>
      </div>
      <div>
        <Label htmlFor="rest-text" hint={rest.trim() ? `≈ ${spokenSeconds(rest, speed).toFixed(1)} s` : undefined}>After the hook — over B-roll</Label>
        <Textarea
          id="rest-text"
          lang="de"
          rows={4}
          spellCheck={false}
          value={rest}
          placeholder="Der Rest des Skripts, gesprochen über B-Roll."
          onChange={(e) => onChange({ hook, rest: e.target.value })}
        />
      </div>
    </Section>
  );
}
