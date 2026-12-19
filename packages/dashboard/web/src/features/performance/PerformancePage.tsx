import { useState } from "react";
import { Navigate, NavLink, Route, Routes, useMatch, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { BarChart3, CircleAlert, Database, Images, LayoutDashboard, Lightbulb, RefreshCw, TableProperties, Users } from "lucide-react";
import { toast } from "sonner";
import { ApiError, api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/format";
import { keys, usePerformance } from "@/lib/queries";
import type { PerformanceOverview, SyncReport } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { EmptyState, Segmented, Select, Skeleton } from "@/components/ui/primitives";
import { AdPage } from "./AdPage";
import { AdsPage } from "./AdsPage";
import { AudiencePage } from "./AudiencePage";
import { CreativesPage } from "./CreativesPage";
import { LearnPage } from "./LearnPage";
import { OverviewPage } from "./OverviewPage";
import { Sources, SourcesPage } from "./SourcesPage";
import { RANGES, rangeLabel, useFilters, useReport, type Goal, type Report } from "./data";

const TABS = [
  { path: "", label: "Overview", icon: LayoutDashboard },
  { path: "/ads", label: "Ads", icon: TableProperties },
  { path: "/creatives", label: "Hooks & ideas", icon: Images },
  { path: "/audience", label: "Audience", icon: Users },
  { path: "/learn", label: "Learn", icon: Lightbulb },
  { path: "/sources", label: "Sources", icon: Database },
];

/** What every page of the dashboard works with. */
export interface PageProps { report: Report; goal: Goal; overview: PerformanceOverview; onSync: () => Promise<void>; onRunTeardowns: () => Promise<void> }

export default function PerformancePage() {
  const overview = usePerformance();
  const report = useReport();
  const filters = useFilters();
  const client = useQueryClient();
  const [syncing, setSyncing] = useState(false);
  const d = overview.data, r = report.data;
  const goal: Goal = filters.goal ?? r?.goal ?? "leads";
  // These pages don't follow the date range: the audience covers Meta's whole window, the others aren't about dates.
  const ranged = !["audience", "learn", "sources"].includes(useMatch("/performance/:tab")?.params.tab ?? "");

  async function sync() {
    setSyncing(true);
    try {
      const result = await api.performanceSync();
      await client.invalidateQueries({ queryKey: keys.performance });
      reportSync(result);
    } catch (err) { toast.error("Sync failed", { description: errorMessage(err) }); }
    finally { setSyncing(false); }
  }

  async function runTeardowns() {
    if (!d) return;
    try {
      const t = await api.runTeardowns();
      await client.invalidateQueries({ queryKey: keys.performance });
      const skipped = t.skipped ? ` · ${t.skipped} skipped by the ${d.teardown.maxPerRun}-call cap` : "";
      const missing = t.needsTranscript ? ` · ${t.needsTranscript} need a transcript in ${d.teardown.creativesDir}` : "";
      toast.success(`${t.done} ads torn down with ${t.llmCalls} LLM call${t.llmCalls === 1 ? "" : "s"}`, { description: `${t.patterns} patterns${skipped}${missing}${t.errors ? ` · ${t.errors} failed` : ""}` });
    } catch (err) { toast.error("Teardown failed", { description: errorMessage(err) }); }
  }

  const failure = overview.error ?? report.error;
  const props = d && r ? { report: r, goal, overview: d, onSync: sync, onRunTeardowns: runTeardowns } : undefined;
  const syncButton = <Button variant="primary" loading={syncing} onClick={sync} data-testid="perf-sync"><RefreshCw /> Sync now</Button>;

  return (
    <div className="relative h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-7xl px-4 pt-6 pb-12 sm:px-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight text-fg">Performance</h1>
            <p className="mt-1 text-sm text-fg-muted">
              {r?.bounds ? <>{r.accounts.find((a) => a.id === r.accountId)?.name ?? r.accounts.map((a) => a.name).join(", ")} · {ranged ? `${rangeLabel(r.range)}${r.previousRange ? `, compared with ${rangeLabel(r.previousRange)}` : ""}` : `data from ${rangeLabel({ from: r.bounds.from, to: r.bounds.to })}`}</>
                : "Which ads win, why they win, and what to make next."}
            </p>
          </div>
          {syncButton}
        </header>

        <div className="top-0 z-20 -mx-4 sm:sticky mt-4 border-b border-line bg-bg/95 px-4 backdrop-blur sm:-mx-6 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <nav aria-label="Performance pages" className="-mb-px flex max-w-full overflow-x-auto [scrollbar-width:none]">
              {TABS.map(({ path, label, icon: Icon }) => (
                <NavLink key={path} to={filters.to(path)} end={path === ""}
                  className={({ isActive }) => cn("inline-flex h-11 items-center gap-1.5 border-b-2 px-3 text-sm font-medium whitespace-nowrap", isActive ? "border-accent text-fg" : "border-transparent text-fg-muted hover:text-fg")}>
                  <Icon className="size-4" aria-hidden /> {label}
                </NavLink>
              ))}
            </nav>
            {!!r?.bounds && (
              <div className="flex flex-wrap items-center gap-2 py-1.5">
                {ranged && <Segmented label="Date range" size="sm" value={filters.days} onChange={(days) => filters.set({ days: days === "30" ? undefined : days })} options={RANGES.map((x) => ({ ...x }))} />}
                <Segmented<Goal> label="Count as a result" size="sm" value={goal} onChange={(g) => filters.set({ goal: g === r.goal ? undefined : g })}
                  options={[{ value: "leads", label: "Leads", title: "Judge the ads by cost per lead" }, { value: "purchases", label: "Purchases", title: "Judge the ads by cost per purchase" }]} />
                {r.accounts.length > 1 && (
                  <Select aria-label="Ad account" className="h-8 w-auto text-xs" value={r.accountId ?? ""} onChange={(e) => filters.set({ account: e.target.value || undefined })}>
                    {new Set(r.accounts.map((a) => a.currency ?? "EUR")).size === 1 && <option value="">All accounts</option>}
                    {r.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </Select>
                )}
              </div>
            )}
          </div>
        </div>

        <div className={cn("pt-5 transition-opacity", report.isPlaceholderData && "opacity-60")}>
          {!props ? (failure ? <LoadError error={failure} onRetry={() => { void overview.refetch(); void report.refetch(); }} /> : <PageSkeleton />)
            : (
              <Routes>
                <Route path="sources" element={<SourcesPage {...props} />} />
                {props.report.bounds ? (
                  <>
                    <Route index element={<OverviewPage {...props} />} />
                    <Route path="ads" element={<AdsPage {...props} />} />
                    <Route path="ads/:adId" element={<AdRoute {...props} />} />
                    <Route path="creatives" element={<CreativesPage {...props} />} />
                    <Route path="audience" element={<AudiencePage {...props} />} />
                    <Route path="learn" element={<LearnPage {...props} />} />
                    <Route path="*" element={<Navigate to={filters.to("")} replace />} />
                  </>
                ) : (
                  <Route path="*" element={
                    <>
                      <EmptyState icon={<BarChart3 />} title="No ad data yet"
                        description={`Connect Meta below, or put a daily CSV export from Meta Ads Manager or Google Ads into ${props.overview.inbox.dir}. Then click Sync now.`} action={syncButton} />
                      <Sources data={props.overview} />
                    </>
                  } />
                )}
              </Routes>
            )}
        </div>
      </div>
    </div>
  );
}

/** A fresh page per ad, so nothing typed or opened for one ad carries over to the next. */
function AdRoute(props: PageProps) {
  const { adId = "" } = useParams();
  return <AdPage key={adId} adId={adId} {...props} />;
}

function reportSync(report: SyncReport) {
  const imported = report.files.filter((f) => f.status === "imported");
  const errors = report.files.filter((f) => f.status === "error");
  const synced = report.accounts.filter((a) => a.status === "synced");
  const accountErrors = report.accounts.filter((a) => a.status === "error");
  const warnings = imported.flatMap((f) => (f.warnings ?? []).map((w) => `${f.file}: ${w}`));
  const summary = `${report.adsScored} ads scored · ${report.winners} winners · ${report.losers} losers${warnings.length ? `\n${warnings.join("\n")}` : ""}`;
  if (errors.length) toast.error(`${errors.length} file${errors.length > 1 ? "s" : ""} could not be imported`, { description: errors.map((f) => `${f.file}: ${f.error}`).join("\n") });
  const who = (a: SyncReport["accounts"][number]) => `${a.connectionLabel ? `${a.connectionLabel} · ` : ""}${a.name}`;
  if (accountErrors.length) toast.error(`Sync failed for ${accountErrors.map(who).join(", ")}`, { description: accountErrors.map((a) => a.error).join("\n") });
  if (synced.length) toast.success(`Synced ${synced.map((a) => `${who(a)} ${a.from} → ${a.to}`).join(", ")}`, { description: summary });
  else if (imported.length) toast.success(`${imported.length} file${imported.length > 1 ? "s" : ""} imported`, { description: summary });
  else if (!errors.length && !accountErrors.length) toast.info(report.adsScored ? `Nothing new. ${report.adsScored} ads re-scored.` : "No CSV files in the inbox and no Meta account configured.");
}

export function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  // The page was rebuilt but the running server still has the old routes.
  const outdated = error instanceof ApiError && error.status === 404 && error.message === "Unknown API route";
  return (
    <EmptyState icon={<CircleAlert />} title={outdated ? "Restart the dashboard" : "Couldn't load your ad data"}
      description={outdated ? "This page is newer than the server that is running. Stop it, start `pnpm dashboard` again, and reload." : error.message}
      action={<Button variant="primary" onClick={onRetry}><RefreshCw /> Try again</Button>} />
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-32 rounded-xl" />)}</div>
      <Skeleton className="h-72 rounded-xl" />
    </div>
  );
}
