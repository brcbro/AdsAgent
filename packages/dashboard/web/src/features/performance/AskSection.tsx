import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Bot, Copy, Megaphone, MessageCircleQuestion, Scissors, Send, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import type { AskAnswer, DiagnosisFix } from "@/lib/types";
import { Button, IconButton } from "@/components/ui/button";
import { Badge, Textarea } from "@/components/ui/primitives";

const FIX_ICON: Record<Exclude<DiagnosisFix, "wait">, typeof Bot> = { new_hook: Sparkles, pacing: Scissors, new_cta: Megaphone, landing_page: Megaphone, clone: Copy };

export interface AskHandle { focus: () => void }
export interface AskFocus { adId: string; name: string }

/**
 * "Ask about your data": one LLM call over a compact snapshot of the account. The answer cites ads
 * (click to open them) and may offer one fix, which opens the Agent with a brief for it.
 */
export const AskSection = forwardRef<AskHandle, {
  llmConfigured: boolean; changesReady: boolean; focus: AskFocus | null; onClearFocus: () => void;
  adName: (id: string) => string | undefined; onOpenAd: (id: string) => void;
}>(function AskSection({ llmConfigured, changesReady, focus, onClearFocus, adName, onOpenAd }, ref) {
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<{ question: string; focus: AskFocus | null; answer: AskAnswer } | null>(null);
  const [briefing, setBriefing] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  // Each question is a paid LLM call: one at a time (set synchronously, so a double Enter can't
  // send twice), and only the newest question's answer is ever shown.
  const inFlight = useRef(false);
  const latest = useRef(0);
  const section = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  useImperativeHandle(ref, () => ({
    focus: () => { section.current?.scrollIntoView({ behavior: "smooth", block: "center" }); input.current?.focus({ preventScroll: true }); },
  }));

  const presets = focus
    ? ["Why is this ad winning or losing?", "What should the next version of this ad change?"]
    : ["What should we make next?", "Why are our winners winning?", "Where are we wasting money?", ...(changesReady ? ["What changed since the last data?"] : [])];

  async function ask(q = question) {
    const text = q.trim();
    if (!text || !llmConfigured || inFlight.current) return;
    const id = ++latest.current;
    inFlight.current = true;
    setQuestion(text);
    setAsking(true);
    try {
      const answer = await api.askPerformance(text, focus?.adId);
      if (id === latest.current) setResult({ question: text, focus, answer });
    } catch (err) {
      if (id === latest.current) toast.error("Couldn't answer", { description: errorMessage(err) });
    } finally {
      if (id === latest.current) { inFlight.current = false; setAsking(false); }
    }
  }

  async function followUp(f: NonNullable<AskAnswer["followUp"]>) {
    setBriefing(true);
    try { const { brief } = await api.adBrief(f.adId, f.fix); navigate(`/agent?brief=${encodeURIComponent(brief)}`); }
    catch (err) { toast.error("Couldn't build the brief", { description: errorMessage(err) }); setBriefing(false); }
  }

  const FollowIcon = result?.answer.followUp ? FIX_ICON[result.answer.followUp.fix] : Bot;

  return (
    <section ref={section} className="mt-8" data-testid="perf-ask">
      <h2 className="flex items-center gap-2 text-base font-semibold text-fg"><MessageCircleQuestion className="size-4 text-fg-muted" aria-hidden /> Ask about your data</h2>
      <p className="mt-0.5 text-xs text-fg-muted">Answers come only from the numbers on this page: the best and worst ads, their diagnoses and the winning patterns. One LLM call per question.</p>
      <div className="mt-3 rounded-xl border border-line bg-surface p-4 shadow-xs">
        {focus && (
          <div className="mb-2 flex items-center gap-2 text-xs">
            <Badge tone="accent" className="max-w-full"><span className="truncate">About: {focus.name}</span></Badge>
            <IconButton label="Ask about the whole account" size="icon-sm" onClick={onClearFocus}><X /></IconButton>
          </div>
        )}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
          <Textarea ref={input} aria-label="Your question" value={question} maxLength={500} className="min-h-12 min-w-0 flex-1"
            placeholder={focus ? "What do you want to know about this ad?" : "e.g. Which hook type should the next five ads use?"}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(); } }} />
          <Button type="submit" variant="primary" loading={asking} disabled={!llmConfigured || !question.trim()} data-testid="perf-ask-submit"><Send /> Ask</Button>
        </form>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <button key={p} type="button" disabled={!llmConfigured || asking} onClick={() => void ask(p)}
              className="rounded-full border border-line px-2.5 py-1 text-xs text-fg-secondary hover:bg-subtle hover:text-fg disabled:opacity-50">{p}</button>
          ))}
        </div>
        {!llmConfigured && <p className="mt-2 text-xs text-fg-muted">Set ANTHROPIC_API_KEY or OPENROUTER_API_KEY in .env to ask questions.</p>}
        {result && (
          <div className="mt-4 border-t border-line pt-3" data-testid="perf-ask-answer">
            <p className="text-xs text-fg-muted">{result.focus ? `${result.focus.name} · ` : ""}{result.question}</p>
            <p className="mt-1.5 text-sm whitespace-pre-wrap text-fg">{result.answer.answer}</p>
            {(result.answer.citedAdIds.length > 0 || result.answer.followUp) && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {result.answer.citedAdIds.map((id) => (
                  <button key={id} type="button" onClick={() => onOpenAd(id)} title="Open this ad"
                    className="max-w-64 truncate rounded-md border border-line bg-subtle px-2 py-0.5 text-xs text-accent hover:underline" data-testid="perf-ask-cited">
                    {adName(id) ?? id}
                  </button>
                ))}
                {result.answer.followUp && (
                  <Button size="sm" variant="secondary" className="ml-auto" loading={briefing} onClick={() => followUp(result.answer.followUp!)} data-testid="perf-ask-followup">
                    <FollowIcon /> {result.answer.followUp.label}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
});
