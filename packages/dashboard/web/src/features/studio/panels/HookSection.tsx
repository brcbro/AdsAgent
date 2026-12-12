import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { spokenSeconds } from "@/lib/format";
import { MAX_HOOKS } from "@/lib/types";
import { Button, IconButton } from "@/components/ui/button";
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
 * Hook = what the presenter says on screen; the body plays over B-roll in the same voice. Alternative hooks
 * (B, C, …) share the body: "Create hook variants" renders one video per hook.
 */
export function HookSection({ parts, onChange, speed, variants, onVariantsChange, voiceover, isVariant }: {
  parts: HookParts; onChange: (p: HookParts) => void; speed: number;
  variants: string[]; onVariantsChange: (v: string[]) => void; voiceover?: boolean; isVariant?: boolean;
}) {
  const { hook, rest } = parts;
  const setVariant = (i: number, text: string) => onVariantsChange(variants.map((v, k) => (k === i ? text.replace(/\s*\n\s*/g, " ") : v)));
  return (
    <Section
      title={voiceover ? "Hooks and body" : "Hooks and B-roll"}
      description={voiceover
        ? "The hook opens the video; the body follows. Add alternative hooks to test them: each hook gets its own video with the same body."
        : "The presenter is on screen for the hook. When it ends, B-roll takes over while the same HeyGen voice speaks the body. Add alternative hooks to test them: each gets its own video with the same body."}
    >
      <div>
        <Label htmlFor="hook-text" hint={hook.trim() ? `≈ ${spokenSeconds(hook, speed).toFixed(1)} s` : undefined}>
          {variants.length ? "Hook A" : "Hook"}{voiceover ? "" : " — presenter on screen"}
        </Label>
        <Textarea
          id="hook-text"
          lang="de"
          rows={2}
          spellCheck={false}
          value={hook}
          placeholder="Erster Satz: der Hook, den der Presenter spricht."
          onChange={(e) => onChange({ hook: e.target.value.replace(/\s*\n\s*/g, " "), rest })}
        />
        {!voiceover && <Hint>The presenter hands over to B-roll right after the last word of the hook, in the pause of the real HeyGen voice.</Hint>}
      </div>
      {variants.map((v, i) => (
        <div key={i}>
          <div className="flex items-start gap-1.5">
            <div className="min-w-0 flex-1">
              <Label htmlFor={`hook-variant-${i}`} hint={v.trim() ? `≈ ${spokenSeconds(v, speed).toFixed(1)} s` : undefined}>Hook {hookLetter(i + 1)}</Label>
              <Textarea
                id={`hook-variant-${i}`}
                lang="de"
                rows={2}
                spellCheck={false}
                value={v}
                maxLength={400}
                placeholder="Alternativer Hook für denselben Body."
                onChange={(e) => setVariant(i, e.target.value)}
              />
            </div>
            <IconButton label={`Remove hook ${hookLetter(i + 1)}`} size="icon-sm" className="mt-6" onClick={() => onVariantsChange(variants.filter((_, k) => k !== i))}>
              <X />
            </IconButton>
          </div>
        </div>
      ))}
      {isVariant ? (
        <Hint>This video is a hook variant. Add or change hooks on the original project.</Hint>
      ) : variants.length < MAX_HOOKS - 1 && (
        <Button size="sm" variant="secondary" className="w-full" onClick={() => onVariantsChange([...variants, ""])}>
          <Plus /> Add another hook ({hookLetter(variants.length + 1)})
        </Button>
      )}
      {variants.some((v) => v.trim()) && <Hint>Use “Create hook variants” below to render one video per hook.</Hint>}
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
