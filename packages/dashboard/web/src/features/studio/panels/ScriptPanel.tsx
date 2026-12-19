import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Bot, Clock, History } from "lucide-react";
import { relativeTime, spokenSeconds, wordCount } from "@/lib/format";
import { readScriptHistory } from "@/lib/prefs";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { Badge, Hint, Section } from "@/components/ui/primitives";
import { useStudio } from "../studio-context";
import { HookSection, keepHook, useHookParts } from "./HookSection";
import { ImportedPanel } from "./ImportedPanel";

const TARGET = { min: 20, max: 30 };

export function ScriptPanel() {
  return useStudio().project.imported ? <ImportedPanel /> : <ScriptEditor />;
}

/** The words of the video, once. Below it, where the hook ends and other hooks to test. */
function ScriptEditor() {
  const { project, draft, actions } = useStudio();
  const navigate = useNavigate();
  const d = draft.draft!;
  const script = d.scriptDe ?? "";
  const area = useRef<HTMLTextAreaElement>(null);
  const [history, setHistory] = useState(() => readScriptHistory(project.id));

  // Grow with the content so the whole script is visible without an inner scrollbar.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(220, el.scrollHeight + 2)}px`;
  }, [script]);

  useEffect(() => { if (draft.saveState === "saved") setHistory(readScriptHistory(project.id)); }, [draft.saveState, project.id]);

  const seconds = spokenSeconds(script, d.outputSpeed ?? 1);
  const inRange = seconds >= TARGET.min && seconds <= TARGET.max;
  const voiceover = d.videoFormat === "broll_voiceover";
  const generated = voiceover || !!d.avatar?.heygenAvatarId;
  const [parts, setParts] = useHookParts(script, d.hookDe, (s, hookDe) => draft.update({ scriptDe: s, hookDe }));
  // Avatar videos always keep the presenter for the hook only, then B-roll for the body.
  useEffect(() => {
    if (generated && (d.avatarUntil !== "hook" || d.fullAvatar)) draft.update({ avatarUntil: "hook", fullAvatar: false });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generated, d.avatarUntil, d.fullAvatar]);
  const strategy = d.creativeStrategy;
  const strategyBrief = strategy?.concept?.trim()
    ? `\n\nKreative Strategie / Konzept: ${strategy.concept.trim()}${strategy.client ? `\nKunde: ${strategy.client}` : ""}${strategy.audience ? `\nZielgruppe: ${strategy.audience}` : ""}${strategy.tone ? `\nTon: ${strategy.tone}` : ""}`
    : "";

  return (
    <>
      <Section
        title="What should the video say?"
        description="In German. The voice reads exactly this, and the captions use it too."
        actions={history.length > 0 ? (
          <Menu
            className="w-80"
            trigger={<Button size="sm" variant="ghost" aria-label="Earlier versions of the script"><History /> Earlier</Button>}
            items={history.map((h) => ({
              label: relativeTime(h.at),
              description: h.text.slice(0, 90) + (h.text.length > 90 ? "…" : ""),
              onSelect: () => draft.update({ scriptDe: h.text, hookDe: keepHook(h.text, d.hookDe) }),
            }))}
          />
        ) : undefined}
      >
        <div>
          <label htmlFor="script" className="sr-only">German script</label>
          <textarea
            id="script"
            ref={area}
            value={script}
            onChange={(e) => draft.update({ scriptDe: e.target.value, hookDe: keepHook(e.target.value, d.hookDe) })}
            spellCheck={false}
            lang="de"
            placeholder="Schreib hier dein deutsches Skript…"
            className="w-full resize-none rounded-md border border-line bg-surface px-3.5 py-3 text-base leading-7 text-fg shadow-xs transition-[border-color,box-shadow] outline-none hover:border-line-strong focus:border-accent focus:ring-3 focus:ring-accent/15"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            <span className="tabular">{wordCount(script)} words</span>
            <Badge tone={!script.trim() ? "neutral" : inRange ? "success" : "warning"} className="ml-auto">
              <Clock className="size-3" aria-hidden /> about {Math.round(seconds)} seconds
            </Badge>
          </div>
          {script.trim() && !inRange && (
            <Hint className="text-warning">{seconds < TARGET.min ? "A bit short" : "A bit long"}: ads work best at {TARGET.min}–{TARGET.max} seconds.</Hint>
          )}
        </div>
        <Button
          variant="secondary"
          className="w-full"
          onClick={() => navigate(`/agent?brief=${encodeURIComponent(`Bitte ${script.trim() ? "verbessere dieses Skript" : "schreibe ein Skript"} für eine ${TARGET.min}–${TARGET.max}-sekündige Meta-Videoanzeige:\n\n${script}${strategyBrief}`)}`)}
        >
          <Bot /> {script.trim() ? "Improve it with the AI Agent" : "Let the AI Agent write it"}
        </Button>
      </Section>

      {script.trim() && (
        <HookSection
          parts={parts}
          onChange={setParts}
          speed={d.outputSpeed ?? 1}
          voiceover={voiceover}
          isVariant={!!project.variantOf}
          variants={d.hookVariants ?? []}
          onVariantsChange={(hookVariants) => draft.update({ hookVariants })}
          create={{ label: actions.copy("variants").label, reason: actions.reasons.variants, loading: actions.running === "variants", run: () => void actions.run("variants") }}
        />
      )}
    </>
  );
}
