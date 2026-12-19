import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Bot, Clock, Film, History, UserRound } from "lucide-react";
import { cn, relativeTime, spokenSeconds, wordCount } from "@/lib/format";
import { readScriptHistory } from "@/lib/prefs";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { Badge, Hint, Input, Label, Section, Segmented } from "@/components/ui/primitives";
import type { VideoFormat } from "@/lib/types";
import { Tip } from "@/components/ui/tooltip";
import { useStudio } from "../studio-context";
import { HookSection, keepHook, useHookParts } from "./HookSection";
import { ImportedPanel } from "./ImportedPanel";
import { StrategySection } from "./StrategySection";

const TARGET = { min: 20, max: 30 };

export function ScriptPanel() {
  return useStudio().project.imported ? <ImportedPanel /> : <ScriptEditor />;
}

function ScriptEditor() {
  const { project, draft } = useStudio();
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
  const hasPresenter = !voiceover && !!d.avatar?.heygenAvatarId;
  const showHooks = hasPresenter || voiceover;
  const [parts, setParts] = useHookParts(script, d.hookDe, (s, hookDe) => draft.update({ scriptDe: s, hookDe }));
  // Avatar videos always keep the presenter for the hook only, then B-roll for the body.
  useEffect(() => {
    if (showHooks && (d.avatarUntil !== "hook" || d.fullAvatar)) draft.update({ avatarUntil: "hook", fullAvatar: false });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showHooks, d.avatarUntil, d.fullAvatar]);
  const strategy = d.creativeStrategy;
  const strategyBrief = strategy?.concept?.trim()
    ? `\n\nKreative Strategie / Konzept: ${strategy.concept.trim()}${strategy.client ? `\nKunde: ${strategy.client}` : ""}${strategy.audience ? `\nZielgruppe: ${strategy.audience}` : ""}${strategy.tone ? `\nTon: ${strategy.tone}` : ""}`
    : "";
  // Structure is a read-only check of exactly what the Hook and B-roll section will produce.
  const segments = script.trim()
    ? [
        { label: "Hook", text: parts.hook },
        { label: "Body", text: parts.rest },
      ].filter((s) => s.text.trim())
    : [];

  return (
    <>
      <Section title="Project">
        <div>
          <Label htmlFor="project-title">Name</Label>
          <Input id="project-title" value={d.title} onChange={(e) => draft.update({ title: e.target.value })} placeholder="Untitled video" />
        </div>
        <div>
          <div className="mb-1.5 text-sm font-medium text-fg">Video format</div>
          <Segmented<VideoFormat>
            label="Video format"
            className="w-full"
            value={d.videoFormat ?? "avatar_broll"}
            onChange={(videoFormat) => draft.update({ videoFormat })}
            options={[
              { value: "avatar_broll", label: <><UserRound /> Avatar + B-roll</>, title: "Presenter for the hook, then B-roll" },
              { value: "broll_voiceover", label: <><Film /> B-roll + voiceover</>, title: "No presenter: B-roll the whole way with an ElevenLabs voice" },
            ]}
          />
          <Hint>{voiceover
            ? "No presenter: B-roll from the first second, with the ElevenLabs voice reading the script."
            : "The HeyGen presenter says the hook on screen, then B-roll plays under the same voice."}</Hint>
        </div>
      </Section>

      <StrategySection />

      <Section
        title="German script"
        description="Spoken by the voice and used for captions."
        actions={
          <Menu
            className="w-80"
            trigger={<Button size="sm" variant="ghost" disabled={!history.length} aria-label="Script history"><History /> History</Button>}
            items={history.map((h) => ({
              label: relativeTime(h.at),
              description: h.text.slice(0, 90) + (h.text.length > 90 ? "…" : ""),
              onSelect: () => draft.update({ scriptDe: h.text, hookDe: keepHook(h.text, d.hookDe) }),
            }))}
          />
        }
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
            className="w-full resize-none rounded-md border border-line bg-surface px-3.5 py-3 text-base leading-7 text-fg shadow-xs transition-[border-color,box-shadow] outline-none hover:border-line-strong focus:border-accent focus:ring-3 focus:ring-accent/15 disabled:bg-subtle"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            <span className="tabular">{wordCount(script)} words</span>
            <span aria-hidden>·</span>
            <span className="tabular">{script.length} characters</span>
            <span className="ml-auto">
              <Tip content={`Meta video ads perform best at ${TARGET.min}–${TARGET.max} s. Estimate at ~2.4 words/s${(d.outputSpeed ?? 1) !== 1 ? ` and ${d.outputSpeed}× export speed` : ""}.`}>
                <span tabIndex={0}>
                  <Badge tone={!script.trim() ? "neutral" : inRange ? "success" : "warning"}>
                    <Clock className="size-3" aria-hidden /> ≈ {Math.round(seconds)} s spoken
                  </Badge>
                </span>
              </Tip>
            </span>
          </div>
          {script.trim() && !inRange && (
            <Hint className="text-warning">
              {seconds < TARGET.min ? `About ${Math.round(TARGET.min - seconds)} s short of the ${TARGET.min}–${TARGET.max} s target.` : `About ${Math.round(seconds - TARGET.max)} s over the ${TARGET.min}–${TARGET.max} s target.`}
            </Hint>
          )}
        </div>
      </Section>

      {showHooks && (
        <HookSection
          parts={parts}
          onChange={setParts}
          speed={d.outputSpeed ?? 1}
          voiceover={voiceover}
          isVariant={!!project.variantOf}
          variants={d.hookVariants ?? []}
          onVariantsChange={(hookVariants) => draft.update({ hookVariants })}
        />
      )}

      {segments.length > 0 && (
        <Section title="Structure" description={hasPresenter
          ? "Check before rendering: the hook is said on screen by the presenter, the body plays over B-roll."
          : voiceover ? "Check before rendering: the whole video plays over B-roll with the voiceover."
          : "Check before rendering: the hook is the first sentence, the body is everything after it."}>
          <ol className="space-y-2">
            {segments.map((s) => (
              <li key={s.label} className="rounded-lg border border-line bg-bg p-3">
                <div className="mb-1 flex items-center justify-between">
                  <span className={cn("text-xs font-semibold", s.label === "Hook" ? "text-accent" : "text-fg-secondary")}>
                    {s.label}{hasPresenter && <span className="font-normal text-fg-muted">{s.label === "Hook" ? " · presenter" : " · B-roll"}</span>}
                  </span>
                  <span className="tabular text-xs text-fg-muted">≈ {spokenSeconds(s.text, d.outputSpeed ?? 1).toFixed(1)} s</span>
                </div>
                <p className="text-sm whitespace-pre-line text-fg-secondary">{s.text}</p>
              </li>
            ))}
          </ol>
        </Section>
      )}

      <Section title="Need a better script?" description="Send this script to the Agent with your notes; it writes a revised German version.">
        <Button
          variant="secondary"
          className="w-full"
          onClick={() => navigate(`/agent?brief=${encodeURIComponent(`Bitte verbessere dieses Skript für eine ${TARGET.min}–${TARGET.max}-sekündige Meta-Videoanzeige:\n\n${script}${strategyBrief}`)}`)}
        >
          <Bot /> Improve with the Agent
        </Button>
      </Section>
    </>
  );
}
