import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Play, TrendingDown, Trophy } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/format";
import { keys, useTeardown } from "@/lib/queries";
import type { LeaderboardRow } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Badge, Segmented, Select, Skeleton } from "@/components/ui/primitives";
import { AskSection } from "./AskSection";
import { AudienceCharts } from "./AudiencePage";
import { byHook, HookTable } from "./CreativesPage";
import { DiagnosisPanel } from "./Diagnosis";
import { EditAdButton } from "./EditAdButton";
import { TeardownView } from "./TeardownView";
import { ChartCard, LineChart } from "./charts";
import { LoadError, PageSkeleton, type PageProps } from "./PerformancePage";
import { TilesWithTrend } from "./TrendCard";
import { AdThumb, EfficiencyBadge, Funnel, InsightsNote } from "./widgets";
import { CURVE_SECONDS, adPreview, efficiency, metric, metricMeta, rangeLabel, show, useAdReport, useFilters, useScoreMap, type AdDetail, type AdReport, type Goal, type PreviewFormat } from "./data";

/** Everything about one ad on one page: is it good, where does it lose people, who buys, and what to change. */
export function AdPage({ adId, overview: d, goal }: PageProps & { adId: string }) {
  const query = useAdReport(adId);
  const filters = useFilters();
  const navigate = useNavigate();
  const score = useScoreMap(d.leaderboard).get(adId);
  const back = <Link to={filters.to("/ads")} className="inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" aria-hidden /> All ads</Link>;
  if (query.error) return <>{back}<LoadError error={query.error} onRetry={() => void query.refetch()} /></>;
  const a = query.data;
  if (!a) return <>{back}<div className="mt-4"><PageSkeleton /></div></>;

  const hooks = byHook(a.variants);
  const detail = a.detail;
  const ran = a.totals.impressions > 0;
  const curve = detail?.playCurve;
  const hasAudience = Object.values(a.breakdowns).some((s) => s?.length);
  return (
    <div className={cn("space-y-4 transition-opacity", query.isPlaceholderData && "opacity-60")} data-testid="ad-page">
      {back}
      <header className="flex flex-wrap items-start gap-4 rounded-xl border border-line bg-surface p-4 shadow-xs">
        <AdThumb adId={adId} has={a.thumb} className="h-32 w-24 rounded-lg" />
        <div className="min-w-0 flex-1 basis-80">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold text-fg">{a.creative.concept}{a.creative.hook && <span className="text-fg-muted"> · Hook {a.creative.hook}</span>}</h2>
            <Flags score={score} status={a.ad.status} />
          </div>
          <p className="mt-1 text-xs break-words text-fg-muted">{a.ad.name}</p>
          <p className="mt-0.5 text-xs break-words text-fg-muted">{[a.ad.campaignName, a.lifetime && `ran ${rangeLabel(a.lifetime)}`, a.lifetime && `${show(a.lifetime.totals.spend, "money", a.currency)} in total`].filter(Boolean).join(" · ")}</p>
          {ran && <Verdict a={a} goal={goal} />}
          <div className="mt-3 flex flex-wrap gap-2">
            {a.ad.platform === "meta" && !a.ad.projectId && <EditAdButton adId={adId} />}
            {a.ad.projectId && <Button size="sm" asChild><Link to={`/studio/${encodeURIComponent(a.ad.projectId)}`}>Open in Studio</Link></Button>}
            {detail?.previewLink?.startsWith("https://") && <Button size="sm" variant="ghost" asChild><a href={detail.previewLink} target="_blank" rel="noreferrer"><ExternalLink /> Open on Meta</a></Button>}
          </div>
        </div>
      </header>

      {!ran ? (
        <div className="rounded-xl border border-dashed border-line-strong p-6 text-center text-sm text-fg-muted">
          This ad did not run in the selected range{a.lifetime ? ` (it ran ${rangeLabel(a.lifetime)})` : ""}. <button type="button" className="font-medium text-accent hover:underline" onClick={() => filters.set({ days: "0" })}>Show all dates</button>
        </div>
      ) : (
        <TilesWithTrend tiles={["spend", "results", "costPerResult", "hookRate", "holdRate", "ctr"]} totals={a.totals} previous={a.previous} daily={a.daily} range={a.range} goal={goal} currency={a.currency}
          compare={`vs previous ${a.range.days} days`}
          side={<ChartCard title="From view to result" hint="Each step against the average of all your ads" data-testid="ad-funnel"><Funnel totals={a.totals} account={a.account} goal={goal} /></ChartCard>} />
      )}

      {score?.diagnosis && <section className="rounded-xl border border-line bg-surface p-4 shadow-xs"><DiagnosisPanel row={score} /><p className="mt-2 text-xs text-fg-muted">Covers the last 30 days of data and judges the last step by {score.goal === "leads" ? "leads" : "purchases"}{(score.goal ?? "purchases") !== goal ? ", which is what the campaigns are set up for, whatever is selected above" : ""}.</p></section>}

      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard className="lg:col-span-2" title="When people stop watching" data-testid="ad-retention" hint={curve ? retentionText(curve, a.accountCurve) : "Share of plays still watching at each second"}
          table={curve && { columns: ["Second", "This ad", "Your average"], rows: curve.slice(0, CURVE_SECONDS.length).map((v, i) => [`${CURVE_SECONDS[i]}${i === CURVE_SECONDS.length - 1 ? "+" : ""}`, `${Math.round(v)}%`, a.accountCurve ? `${Math.round(a.accountCurve[i] ?? 0)}%` : "—"]) }}>
          {curve ? <Retention curve={curve} average={a.accountCurve} /> : <QuartileNote a={a} />}
        </ChartCard>
        <Facts a={a} detail={detail} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <CreativeCard a={a} detail={detail} connected={d.meta.configured} />
        <div className="min-w-0 space-y-4">
          {a.variants.length > 0 && a.creative.hook && (
            <ChartCard title="Against its other hooks" hint="Same idea, different opening, in the selected range" data-testid="ad-variants"><HookTable hooks={hooks} goal={goal} currency={a.currency} current={adId} /></ChartCard>
          )}
          <TeardownCard adId={adId} linked={!!a.ad.projectId} enabled={d.teardown.llmConfigured} />
          <ProjectLink key={a.ad.projectId ?? ""} a={a} projects={d.projects} />
        </div>
      </div>

      <section>
        <h2 className="mb-1 text-lg font-semibold text-fg">Who it reaches</h2>
        {hasAudience && detail?.window && <p className="mb-3 text-xs text-fg-muted">{rangeLabel(detail.window)}; these splits don't follow the date range.</p>}
        {hasAudience && <AudienceCharts breakdowns={a.breakdowns} goal={goal} currency={a.currency} />}
        {!hasAudience && a.ad.platform === "meta" && <InsightsNote state={a.insights} empty configured={d.meta.configured} />}
        {!hasAudience && a.ad.platform !== "meta" && <p className="text-sm text-fg-muted">Audience splits are available for Meta ads.</p>}
      </section>

      {score && <AskSection llmConfigured={d.teardown.llmConfigured} changesReady={d.changes.ready} focus={{ adId, name: a.ad.name }} onClearFocus={() => navigate(filters.to("/learn"))}
        adName={(id) => d.leaderboard.find((r) => r.adId === id)?.ad.name} onOpenAd={(id) => navigate(filters.adPath(id))} />}
    </div>
  );
}

function Flags({ score, status }: { score?: LeaderboardRow; status?: string }) {
  return (
    <>
      {score?.isWinner && <Badge tone="success"><Trophy className="size-3" /> Winner</Badge>}
      {score?.isLoser && <Badge tone="danger">Loser</Badge>}
      {score?.isFatigued && <Badge tone="warning"><TrendingDown className="size-3" /> Fatigued</Badge>}
      {status && <Badge tone={status === "ACTIVE" ? "success" : status === "DISAPPROVED" || status === "WITH_ISSUES" ? "warning" : "neutral"} dot>{status === "ACTIVE" ? "Running" : status.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())}</Badge>}
    </>
  );
}

/** The answer before the charts: cheap or expensive, and at which step it differs from the other ads. */
function Verdict({ a, goal }: { a: AdReport; goal: Goal }) {
  const e = efficiency(a.totals, a.account, goal);
  const one = goal === "leads" ? "lead" : "purchase";
  const stages = ([["hookRate", "stops people scrolling"], ["holdRate", "keeps them watching"], ["ctr", "gets the click"], ["resultRate", "converts after the click"]] as const).flatMap(([key, good]) => {
    const own = metric(a.totals, key, goal), peer = metric(a.account, key, goal);
    return own !== undefined && peer ? [{ key, good, ratio: own / peer }] : [];
  });
  const strong = stages.filter((s) => s.ratio >= 1.15).sort((x, y) => y.ratio - x.ratio)[0];
  const weak = stages.filter((s) => s.ratio <= 0.85).sort((x, y) => x.ratio - y.ratio)[0];
  const parts = e.level === "early" ? [] : [strong && `It ${strong.good} better than your other ads (${strong.ratio.toFixed(1)}×)`, weak && `${strong ? "but" : "It"} ${weak.good} less well (${weak.ratio.toFixed(1)}×)`].filter(Boolean);
  return (
    <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-fg" data-testid="ad-verdict">
      <EfficiencyBadge totals={a.totals} account={a.account} goal={goal} />
      <span>{e.level === "cheap" ? `Cheaper than your average ${one}.` : e.level === "expensive" ? `More expensive than your average ${one}.` : e.level === "average" ? `About your average price per ${one}.` : `${e.note}.`}{parts.length > 0 && ` ${parts.join(", ")}.`}</span>
    </p>
  );
}

function retentionText(curve: number[], average?: number[]): string {
  const at3 = Math.round(curve[3] ?? 0);
  const peer = average?.[3] === undefined ? "" : ` (your average: ${Math.round(average[3])}%)`;
  // The biggest single loss after the opening, where a cut or a new line would help most.
  let drop = 4;
  for (let i = 4; i < Math.min(15, curve.length); i++) if (curve[i - 1] - curve[i] > curve[drop - 1] - curve[drop]) drop = i;
  return `${at3}% are still watching at 3 seconds${peer}. The biggest drop after that is at second ${CURVE_SECONDS[drop]}.`;
}

function Retention({ curve, average }: { curve: number[]; average?: number[] }) {
  // Meta's last bucket is open-ended ("60 seconds and more"); a short video simply ends earlier.
  const last = curve.reduce((end, v, i) => (v > 0 ? i : end), 0);
  const n = Math.min(CURVE_SECONDS.length, Math.max(last + 2, 10));
  const seconds = CURVE_SECONDS.slice(0, n);
  const end = seconds[n - 1];
  return (
    <LineChart label="Share of plays still watching" labels={seconds.map((s) => `${s} s`)} positions={seconds.map((s) => s / end)} max={100} format={(v) => (v === undefined ? "—" : `${Math.round(v)}%`)} height={400}
      axisLabels={seconds.flatMap((s, i) => ([0, 3, 6, 10, 15, 20, 30, 40, 50, 60].includes(s) ? [{ at: i, text: `${s}s` }] : []))}
      series={[{ label: "This ad", values: curve.slice(0, n), color: "var(--viz-1)", fill: true }, ...(average ? [{ label: "Average of your ads", values: average.slice(0, n), color: "var(--fg-muted)", dashed: true }] : [])]} />
  );
}

/** Without Meta's second-by-second curve (CSV imports, Google), the quartiles still show the shape. */
function QuartileNote({ a }: { a: AdReport }) {
  const base = a.totals.impressions;
  const steps = ([["25%", a.totals.p25], ["50%", a.totals.p50], ["75%", a.totals.p75], ["100%", a.totals.p100]] as const).filter(([, v]) => v !== undefined);
  if (!steps.length || !base) return <p className="py-16 text-center text-sm text-fg-muted">No watch-time data for this ad.</p>;
  return <LineChart label="Share of impressions that reached each part of the video" labels={["Shown", ...steps.map(([l]) => `${l} watched`)]} format={(v) => show(v, "pct")} series={[{ label: "Reached", values: [1, ...steps.map(([, v]) => v! / base)], color: "var(--viz-1)", fill: true }]} max={1} />;
}

function Facts({ a, detail }: { a: AdReport; detail?: AdDetail }) {
  const t = a.lifetime?.totals ?? a.totals;
  const m = (key: Parameters<typeof metric>[1]) => show(metric(t, key, a.goal), metricMeta(key, a.goal).format, a.currency);
  const age = detail?.ageMin ? `${detail.ageMin}–${detail.ageMax ?? 65}${(detail.ageMax ?? 65) >= 65 ? "+" : ""}` : undefined;
  const rows: Array<[string, string | undefined, string?]> = [
    ["People reached", detail?.reach === undefined ? undefined : show(detail.reach, "int"), "Different people, counted once"],
    ["Times each saw it", detail?.frequency?.toFixed(1), "Above about 3, people start to tire of an ad"],
    ["Average watch time", detail?.avgWatchS === undefined ? undefined : `${detail.avgWatchS} s`],
    ["Watched to the end", metric(t, "completionRate") === undefined ? undefined : m("completionRate")],
    ["Cost per click", m("cpc")], ["CPM", m("cpm")],
    ["Page load rate", t.landingViews ? m("landingRate") : undefined, "Landing page views ÷ link clicks"],
    ["Purchases", a.goal === "leads" && t.purchases ? show(t.purchases, "int") : undefined], ["ROAS", t.value ? m("roas") : undefined],
    ["Reactions", t.reactions === undefined ? undefined : show(t.reactions, "int")], ["Comments", t.comments === undefined ? undefined : show(t.comments, "int")],
    ["Shares", t.shares === undefined ? undefined : show(t.shares, "int")], ["Saves", t.saves === undefined ? undefined : show(t.saves, "int")],
    ["Targeting", [age && `age ${age}`, detail?.countries?.join(", ")].filter(Boolean).join(" · ") || undefined],
  ];
  return (
    <ChartCard title="All-time facts" hint="Since the ad started, not only the selected range" data-testid="ad-facts">
      <dl className="divide-y divide-line">
        {rows.filter(([, v]) => v !== undefined).map(([k, v, hint]) => <div key={k} className="flex items-baseline justify-between gap-3 py-1.5 text-sm" title={hint}><dt className="text-fg-muted">{k}</dt><dd className="tabular text-right font-medium text-fg">{v}</dd></div>)}
      </dl>
    </ChartCard>
  );
}

/** The ad as people see it: Meta's own player on request, and the words around the video. */
function CreativeCard({ a, detail, connected }: { a: AdReport; detail?: AdDetail; connected: boolean }) {
  const [format, setFormat] = useState<PreviewFormat>("reels");
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const canPreview = a.ad.platform === "meta" && connected;
  async function load(next: PreviewFormat) {
    setFormat(next); setLoading(true); setUrl(null);
    try { setUrl((await adPreview(a.ad.id, next)).url); } catch (err) { toast.error("Couldn't load the preview", { description: errorMessage(err) }); }
    finally { setLoading(false); }
  }
  const body = detail?.body?.trim();
  return (
    <ChartCard title="The ad itself" data-testid="ad-creative" className="self-start"
      actions={url && <Segmented<PreviewFormat> label="Placement" size="sm" value={format} disabled={loading} onChange={(f) => void load(f)} options={[{ value: "reels", label: "Reels" }, { value: "feed", label: "Feed" }, { value: "story", label: "Story" }]} />}>
      <div className="flex flex-col gap-4 xl:flex-row">
        <div className="relative mx-auto shrink-0">
          {url ? <iframe key={url} src={url} title={`Preview of ${a.creative.concept}`} className="h-[640px] w-[340px] max-w-full rounded-lg border border-line bg-white" sandbox="allow-scripts allow-same-origin allow-popups" referrerPolicy="no-referrer" allow="autoplay; encrypted-media" data-testid="ad-preview" />
            : (
              <div className="relative h-80 w-60">
                <AdThumb adId={a.ad.id} has={a.thumb} className="block size-full rounded-lg" />
                {canPreview && <span className="absolute inset-x-0 bottom-4 grid place-items-center"><Button variant="primary" loading={loading} onClick={() => void load(format)} data-testid="ad-play"><Play /> Play the ad</Button></span>}
              </div>
            )}
        </div>
        <div className="min-w-0 flex-1 text-sm">
          {detail?.title && <p className="font-semibold text-fg">{detail.title}</p>}
          {body ? (
            <>
              <p className={cn("mt-1.5 break-words whitespace-pre-line text-fg-secondary", !open && "line-clamp-[10]")}>{body}</p>
              {body.length > 350 && <button type="button" className="mt-1 text-xs font-medium text-accent hover:underline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "Show less" : "Show all text"}</button>}
            </>
          ) : <p className="text-fg-muted">The ad's text loads with the audience data from Meta.</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            {detail?.cta && <Badge tone="neutral">Button: {detail.cta.toLowerCase().replace(/_/g, " ")}</Badge>}
            {detail?.landingUrl && /^https?:\/\//.test(detail.landingUrl) && <a href={detail.landingUrl} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 text-accent hover:underline"><ExternalLink className="size-3 shrink-0" aria-hidden /><span className="truncate">{new URL(detail.landingUrl).hostname}</span></a>}
          </div>
        </div>
      </div>
    </ChartCard>
  );
}

function TeardownCard({ adId, linked, enabled }: { adId: string; linked: boolean; enabled: boolean }) {
  const client = useQueryClient();
  const teardown = useTeardown(adId);
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      const r = await api.runTeardowns([adId]);
      await Promise.all([client.invalidateQueries({ queryKey: keys.teardown(adId) }), client.invalidateQueries({ queryKey: keys.performance }), client.invalidateQueries({ queryKey: keys.patterns })]);
      const item = r.items[0];
      if (item?.status === "done") toast.success("Ad torn down");
      else toast.warning(item?.status === "needs_transcript" ? "Transcript needed" : "Teardown failed", { description: item?.error });
    } catch (err) { toast.error("Teardown failed", { description: errorMessage(err) }); }
    finally { setBusy(false); }
  }
  return (
    <ChartCard title="Why it works" hint="Hook type, angle, persona and pacing, read from the script" data-testid="perf-teardown"
      actions={<Button size="sm" loading={busy} disabled={!enabled} onClick={() => void run()} title={enabled ? "Analyse the script (one AI call)" : "Set an LLM key in .env first"}>{teardown.data?.structure ? "Re-run teardown" : "Tear down"}</Button>}>
      {teardown.isPending ? <Skeleton className="h-16" /> : !teardown.data ? (
        <p className="text-sm text-fg-muted">Not analysed yet. {linked ? "The linked project's script is used, so no transcript is needed." : "Ads made elsewhere need a transcript in the creatives folder first."}</p>
      ) : teardown.data.status !== "done" ? <p className="text-sm text-warning">{teardown.data.error ?? teardown.data.status}</p> : <TeardownView t={teardown.data} />}
    </ChartCard>
  );
}

function ProjectLink({ a, projects }: { a: AdReport; projects: Array<{ id: string; title: string }> }) {
  const client = useQueryClient();
  const [projectId, setProjectId] = useState(a.ad.projectId ?? "");
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      // Same project: keep the variant the ad was matched to; a different project has other variants.
      await api.linkAd(a.ad.id, projectId || null, projectId && projectId === a.ad.projectId ? a.ad.variantKey : undefined);
      await client.invalidateQueries({ queryKey: keys.performance });
      toast.success(projectId ? "Ad linked to project" : "Link removed");
    } catch (err) { toast.error("Couldn't save the link", { description: errorMessage(err) }); }
    finally { setSaving(false); }
  }
  return (
    <ChartCard title="Studio project" hint="Links the ad to the project it was made from, so the Studio shows how each version did">
      <div className="flex gap-2">
        <Select aria-label="Linked project" className="min-w-0" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">Not linked</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.title} ({p.id})</option>)}
        </Select>
        <Button loading={saving} disabled={(a.ad.projectId ?? "") === projectId} onClick={() => void save()}>Save link</Button>
      </div>
    </ChartCard>
  );
}
