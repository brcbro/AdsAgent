import { useMemo } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowDown, ArrowUp, LayoutGrid, Link2, List, Search, TrendingDown, Trophy } from "lucide-react";
import { cn } from "@/lib/format";
import type { LeaderboardRow } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Badge, Chip, EmptyState, SearchInput, Segmented, Select } from "@/components/ui/primitives";
import { Sparkline } from "./charts";
import { DiagnosisLine } from "./Diagnosis";
import { AdName, AdThumb, EfficiencyBadge } from "./widgets";
import { LOWER_IS_BETTER, metric, metricMeta, show, useFilters, useScoreMap, type Goal, type MetricKey, type ReportAd } from "./data";
import type { PageProps } from "./PerformancePage";

type Filter = "all" | "winners" | "losers" | "fatigued" | "linked";
type SortKey = MetricKey | "score";
interface Row { a: ReportAd; s?: LeaderboardRow }

const FILTERS: Array<{ value: Filter; label: string; hint: string; test: (r: Row) => boolean }> = [
  { value: "all", label: "All", hint: "Every ad that ran in the range", test: () => true },
  { value: "winners", label: "Winners", hint: "Top of the account on the 30-day score", test: (r) => !!r.s?.isWinner },
  { value: "losers", label: "Losers", hint: "Bottom of the account on the 30-day score", test: (r) => !!r.s?.isLoser },
  { value: "fatigued", label: "Fatigued", hint: "Winners whose hook or click rate fell over 30% in the last 7 days", test: (r) => !!r.s?.isFatigued },
  { value: "linked", label: "Made here", hint: "Linked to a Studio project", test: (r) => !!r.a.ad.projectId },
];
const COLUMNS: SortKey[] = ["spend", "results", "costPerResult", "hookRate", "holdRate", "ctr", "cpm", "score"];
const SCORE_HINT = "Compares hook, hold, click rate and cost per result (leads or purchases, whichever the campaigns aim for) with the other ads of the account over the last 30 days. Above 0 is better than average.";

const valueOf = (r: Row, key: SortKey, goal: Goal) => (key === "score" ? r.s?.score : metric(r.a.totals, key, goal));
const PLATFORM: Record<string, string> = { meta: "Meta", google: "Google" };

export function AdsPage({ report, goal, overview }: PageProps) {
  const filters = useFilters();
  const { params, set } = filters;
  const scores = useScoreMap(overview.leaderboard);
  const projects = useMemo(() => new Map(overview.projects.map((p) => [p.id, p.title])), [overview.projects]);
  const query = params.get("q") ?? "";
  const filter = FILTERS.find((f) => f.value === params.get("show")) ?? FILTERS[0];
  const campaign = params.get("campaign") ?? "";
  const grid = params.get("view") === "grid";
  const sort = (COLUMNS as string[]).includes(params.get("sort") ?? "") ? params.get("sort") as SortKey : "spend";
  const reversed = params.get("dir") === "reverse";

  const all = useMemo<Row[]>(() => report.ads.map((a) => ({ a, s: scores.get(a.ad.id) })), [report.ads, scores]);
  const campaigns = useMemo(() => [...new Set(all.flatMap((r) => r.a.ad.campaignName ?? []))].sort(), [all]);
  const rows = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    // Best first: for a cost that is the smallest number.
    const sign = (sort !== "score" && LOWER_IS_BETTER.has(sort) ? 1 : -1) * (reversed ? -1 : 1);
    return all.filter((r) => {
      const text = `${r.a.ad.name} ${r.a.creative.concept} ${r.a.ad.campaignName ?? ""} ${r.a.ad.adsetName ?? ""}`.toLowerCase();
      return filter.test(r) && (!campaign || r.a.ad.campaignName === campaign) && words.every((w) => text.includes(w));
    }).sort((x, y) => {
      const a = valueOf(x, sort, goal), b = valueOf(y, sort, goal);
      if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? 1 : -1;
      return (a - b) * sign;
    });
  }, [all, filter, campaign, query, sort, reversed, goal]);

  const onSort = (key: SortKey) => set(key === sort ? { dir: reversed ? undefined : "reverse" } : { sort: key, dir: undefined });
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchInput value={query} onChange={(q) => set({ q })} placeholder="Search ads, hooks, campaigns…" className="w-full sm:w-72" />
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => <span key={f.value} title={f.hint}><Chip active={f.value === filter.value} count={all.filter(f.test).length} onClick={() => set({ show: f.value === "all" ? undefined : f.value })}>{f.label}</Chip></span>)}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {campaigns.length > 1 && (
            <Select aria-label="Campaign" className="h-8 w-44 text-xs" value={campaign} onChange={(e) => set({ campaign: e.target.value || undefined })}>
              <option value="">All campaigns</option>
              {campaigns.map((c) => <option key={c}>{c}</option>)}
            </Select>
          )}
          {grid && (
            <Select aria-label="Sort by" className="h-8 w-40 text-xs" value={sort} onChange={(e) => set({ sort: e.target.value, dir: undefined })}>
              {COLUMNS.map((c) => <option key={c} value={c}>{c === "score" ? "Score" : metricMeta(c, goal).label}</option>)}
            </Select>
          )}
          <Segmented label="View" size="sm" value={grid ? "grid" : "table"} onChange={(v) => set({ view: v === "grid" ? "grid" : undefined })}
            options={[{ value: "table", label: <><List aria-hidden /> Table</> }, { value: "grid", label: <><LayoutGrid aria-hidden /> Gallery</> }]} />
        </div>
      </div>
      {!rows.length ? (
        <EmptyState icon={<Search />} title="No ad matches" description={filter.value === "winners" || filter.value === "losers" ? "Winners and losers need at least 1,000 impressions and €20 spend in the last 30 days." : "Try another filter, search or date range."}
          action={<Button onClick={() => set({ q: undefined, show: undefined, campaign: undefined })}>Clear filters</Button>} />
      ) : grid ? <Gallery rows={rows} report={report} goal={goal} />
        : <AdsTable rows={rows} report={report} goal={goal} sort={sort} reversed={reversed} onSort={onSort} projects={projects} />}
      <p className="mt-3 text-xs text-fg-muted">{rows.length} of {all.length} ads that ran in this range. Click one to see why it performs the way it does.</p>
    </div>
  );
}

function Flags({ s }: { s?: LeaderboardRow }) {
  if (!s) return null;
  return (
    <>
      {s.isWinner && <Badge tone="success"><Trophy className="size-3" /> Winner</Badge>}
      {s.isLoser && <Badge tone="danger">Loser</Badge>}
      {s.isFatigued && <Badge tone="warning"><TrendingDown className="size-3" /> Fatigued</Badge>}
    </>
  );
}

function AdsTable({ rows, report, goal, sort, reversed, onSort, projects }: { rows: Row[]; report: PageProps["report"]; goal: Goal; sort: SortKey; reversed: boolean; onSort: (k: SortKey) => void; projects: Map<string, string> }) {
  const navigate = useNavigate();
  const { adPath } = useFilters();
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-xs">
      <table className="w-full min-w-[1040px] text-sm" data-testid="perf-leaderboard">
        <thead className="bg-subtle text-xs text-fg-muted">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-medium">Ad</th>
            {COLUMNS.map((c) => {
              const meta = c === "score" ? { label: "Score", hint: SCORE_HINT } : metricMeta(c, goal);
              const ascending = (c !== "score" && LOWER_IS_BETTER.has(c)) !== reversed;
              return (
                <th scope="col" key={c} className="px-2 py-2 text-right font-medium" aria-sort={sort === c ? (ascending ? "ascending" : "descending") : undefined}>
                  <button type="button" title={meta.hint} onClick={() => onSort(c)} className={cn("inline-flex items-center gap-1 rounded px-1 whitespace-nowrap hover:text-fg", sort === c && "text-fg")}>
                    {meta.label}{sort === c && (ascending ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map(({ a, s }) => {
            const cell = (key: MetricKey) => show(metric(a.totals, key, goal), metricMeta(key, goal).format, report.currency);
            return (
              <tr key={a.ad.id} className="cursor-pointer hover:bg-subtle" onClick={() => navigate(adPath(a.ad.id))}>
                <td className="max-w-[400px] px-3 py-2.5">
                  <div className="flex items-start gap-3">
                    <AdThumb adId={a.ad.id} has={a.thumb} className="h-14 w-10" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {/* The row is clickable for the mouse; this link is the same for the keyboard. */}
                        <Link to={adPath(a.ad.id)} onClick={(e) => e.stopPropagation()} className="min-w-0 hover:underline"><AdName creative={a.creative} /></Link>
                        <Flags s={s} />
                      </div>
                      <p className="mt-0.5 truncate text-xs text-fg-muted" title={a.ad.name}>{PLATFORM[a.ad.platform]} · {a.ad.name}</p>
                      {s?.diagnosis && <DiagnosisLine d={s.diagnosis} />}
                      {a.ad.projectId && (
                        <Link to={`/studio/${encodeURIComponent(a.ad.projectId)}`} onClick={(e) => e.stopPropagation()} className="mt-1 inline-flex items-center gap-1 text-xs text-accent hover:underline">
                          <Link2 className="size-3" aria-hidden /> {projects.get(a.ad.projectId) ?? a.ad.projectId}
                        </Link>
                      )}
                    </div>
                  </div>
                </td>
                <td className="tabular px-2 py-2.5 text-right align-top"><div className="font-medium text-fg">{cell("spend")}</div><Sparkline values={a.trend} width={72} height={20} className="mt-1 ml-auto" /></td>
                <td className="tabular px-2 py-2.5 text-right align-top font-medium text-fg">{cell("results")}</td>
                <td className="tabular px-2 py-2.5 text-right align-top"><div className="mb-1 font-medium text-fg">{cell("costPerResult")}</div><EfficiencyBadge totals={a.totals} account={report.totals} goal={goal} /></td>
                {(["hookRate", "holdRate", "ctr", "cpm"] as const).map((k) => <td key={k} className="tabular px-2 py-2.5 text-right align-top">{cell(k)}</td>)}
                <td className="tabular px-3 py-2.5 text-right align-top">{s ? s.score.toFixed(2) : <span className="text-fg-muted" title="Did not run in the last 30 days of data">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Gallery({ rows, report, goal }: { rows: Row[]; report: PageProps["report"]; goal: Goal }) {
  const { adPath } = useFilters();
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" data-testid="perf-gallery">
      {rows.map(({ a, s }) => (
        <li key={a.ad.id}>
          <Link to={adPath(a.ad.id)} className="group block h-full overflow-hidden rounded-xl border border-line bg-surface shadow-xs transition-shadow hover:shadow-md">
            <div className="relative">
              <AdThumb adId={a.ad.id} has={a.thumb} className="block aspect-[4/5] w-full rounded-none border-0 border-b" />
              <div className="absolute top-2 left-2 flex flex-wrap gap-1"><Flags s={s} /></div>
            </div>
            <div className="p-3">
              <AdName creative={a.creative} className="text-sm" />
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-lg font-semibold text-fg">{show(metric(a.totals, "costPerResult", goal), "money2", report.currency)}</span>
                <EfficiencyBadge totals={a.totals} account={report.totals} goal={goal} />
              </div>
              <p className="text-xs text-fg-muted">{metricMeta("costPerResult", goal).label.toLowerCase()}</p>
              <dl className="tabular mt-2 grid grid-cols-3 gap-1 border-t border-line pt-2 text-xs">
                {(["spend", "hookRate", "ctr"] as const).map((k) => <div key={k}><dt className="truncate text-fg-muted">{k === "spend" ? "Spend" : k === "hookRate" ? "Hook" : "Clicks"}</dt><dd className="font-medium text-fg">{show(metric(a.totals, k, goal), metricMeta(k, goal).format, report.currency)}</dd></div>)}
              </dl>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
