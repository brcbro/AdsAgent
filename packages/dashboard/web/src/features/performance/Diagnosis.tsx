import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Bot, Clapperboard, Copy, Hourglass, Megaphone, Scissors, Sparkles, Stethoscope } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/format";
import type { AdDiagnosis, DiagnosisFix, FunnelStage, LeaderboardRow } from "@/lib/types";
import { Button } from "@/components/ui/button";

const STAGE_LABEL: Record<FunnelStage, string> = { hook: "Hook", hold: "Hold", ctr: "CTR", cpa: "Cost per result" };
const stageLabel = (stage: FunnelStage, goal?: "leads" | "purchases") => (stage !== "cpa" ? STAGE_LABEL[stage] : goal === "leads" ? "Cost per lead" : "Cost per purchase");
/** "CPA" in the server's sentences always means purchases; a cost per lead is written out. */
export const plainCpa = (text: string) => text.replace(/\bCPA\b/g, "cost per purchase");
const STAGE_HINT: Record<FunnelStage, string> = {
  hook: "Do the first 3 seconds stop the scroll?", hold: "Do they keep watching?", ctr: "Do they click?", cpa: "Do clicks turn into conversions?",
};
const pct = (v?: number) => (v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);
const fmt = (stage: FunnelStage, v?: number) => (stage === "cpa" ? (v === undefined ? "—" : `€${v.toFixed(2)}`) : pct(v));
const ratio = (r: number) => `${r >= 10 ? Math.round(r) : r.toFixed(1)}×`;

/** What each fix button says and does; every one opens the Agent with a brief written for that fix. */
const FIX_ACTION: Record<Exclude<DiagnosisFix, "wait">, { label: string; icon: typeof Bot }> = {
  new_hook: { label: "Brief new hooks", icon: Sparkles },
  pacing: { label: "Brief a tighter cut", icon: Scissors },
  new_cta: { label: "Brief new CTAs", icon: Megaphone },
  landing_page: { label: "Brief an offer-matched CTA", icon: Megaphone },
  clone: { label: "Write a brief like this", icon: Copy },
};

export const diagnosisTone = (d: AdDiagnosis) =>
  d.verdict === "strong" ? "text-success" : d.verdict.startsWith("weak_") || d.verdict === "fatigued" ? "text-warning" : "text-fg-muted";

/** One sentence under the ad name in the leaderboard. */
export function DiagnosisLine({ d }: { d: AdDiagnosis }) {
  const Icon = d.fix === "wait" ? Hourglass : Stethoscope;
  return (
    <p className="mt-1 flex items-start gap-1.5 text-xs text-fg-secondary" data-testid="perf-diagnosis" data-verdict={d.verdict}>
      <Icon aria-hidden className={cn("mt-px size-3.5 shrink-0", diagnosisTone(d))} />
      <span className="line-clamp-2" title={plainCpa(d.summary)}>{plainCpa(d.summary)}</span>
    </p>
  );
}

/** The ad's funnel against its account, the bottleneck, and buttons that turn the fix into a brief. */
export function DiagnosisPanel({ row }: { row: LeaderboardRow }) {
  const d = row.diagnosis;
  const navigate = useNavigate();
  const [busy, setBusy] = useState<DiagnosisFix | null>(null);
  if (!d) return null;

  async function brief(fix: DiagnosisFix) {
    setBusy(fix);
    try {
      const { brief } = await api.adBrief(row.adId, fix);
      navigate(`/agent?brief=${encodeURIComponent(brief)}`);
    } catch (err) { toast.error("Couldn't build the brief", { description: errorMessage(err) }); setBusy(null); }
  }

  const fixes: Array<Exclude<DiagnosisFix, "wait">> = [];
  if (d.fix !== "wait") fixes.push(d.fix);
  if ((row.isWinner || d.verdict === "strong") && d.fix !== "clone") fixes.push("clone");

  return (
    <div data-testid="perf-diagnosis-panel">
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">Diagnosis</h3>
      <div className="rounded-lg border border-line p-3">
        <p className="text-sm font-medium text-fg">{plainCpa(d.summary)}</p>
        {d.verdict !== "needs_data" && d.verdict !== "no_baseline" && (
          <ol className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Funnel against the account average">
            {d.stages.map((s) => <StageCell key={s.stage} s={s} goal={d.goal} bottleneck={s.stage === d.weakStage} />)}
          </ol>
        )}
        {(fixes.length > 0 || (row.ad.projectId && (d.fix === "new_hook" || d.fix === "new_cta" || d.fix === "pacing"))) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {fixes.map((f, i) => {
              const a = FIX_ACTION[f];
              const Icon = a.icon;
              return (
                <Button key={f} size="sm" variant={i === 0 ? "primary" : "secondary"} loading={busy === f} disabled={busy !== null && busy !== f}
                  onClick={() => brief(f)} data-testid={`perf-fix-${f}`} title="Opens the Agent with a brief built from this ad's numbers and teardown">
                  <Icon /> {a.label}
                </Button>
              );
            })}
            {row.ad.projectId && (d.fix === "new_hook" || d.fix === "new_cta" || d.fix === "pacing") && (
              <Button size="sm" variant="ghost" asChild>
                <Link to={`/studio/${encodeURIComponent(row.ad.projectId)}`}><Clapperboard /> Edit the project in Studio</Link>
              </Button>
            )}
          </div>
        )}
        {d.fix === "landing_page" && <p className="mt-2 text-xs text-fg-muted">The video does its job; a new video won't fix a page that doesn't convert. Check the landing page and offer first.</p>}
      </div>
    </div>
  );
}

function StageCell({ s, goal, bottleneck }: { s: AdDiagnosis["stages"][number]; goal?: "leads" | "purchases"; bottleneck: boolean }) {
  const width = s.ratio === undefined ? 0 : Math.min(100, (s.ratio / 2) * 100);
  return (
    <li className={cn("rounded-md border p-2", bottleneck ? "border-warning bg-warning-subtle" : "border-line bg-subtle")} title={STAGE_HINT[s.stage]} data-stage={s.stage} data-level={s.level}>
      <div className="flex items-baseline justify-between gap-1">
        <span className="text-[11px] font-medium text-fg-muted uppercase">{stageLabel(s.stage, goal)}</span>
        <span className={cn("tabular text-[11px] font-semibold", s.level === "strong" ? "text-success" : s.level === "weak" ? "text-warning" : "text-fg-muted")}>
          {s.ratio === undefined ? "n/a" : `${ratio(s.stage === "cpa" ? 1 / s.ratio : s.ratio)} avg`}
        </span>
      </div>
      <div className="tabular mt-0.5 text-sm font-medium text-fg">{fmt(s.stage, s.value)}</div>
      <div className="relative mt-1.5 h-1.5 rounded-full bg-line" aria-hidden>
        <div className={cn("h-full rounded-full", s.level === "strong" ? "bg-success" : s.level === "weak" ? "bg-warning" : "bg-fg-muted/50")} style={{ width: `${width}%` }} />
        <div className="absolute inset-y-[-2px] left-1/2 w-px bg-fg-muted" title="Account average" />
      </div>
      <div className="tabular mt-1 text-[11px] text-fg-muted">avg {fmt(s.stage, s.baseline)}</div>
    </li>
  );
}
