import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BarChart3, FolderInput, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { keys } from "@/lib/queries";
import type { AdPlatform, NormalizationReport, PerformanceOverview } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Badge, Switch } from "@/components/ui/primitives";
import { MetaConnectionsDialog } from "./MetaConnectionsDialog";
import { InsightsNote } from "./widgets";
import { show } from "./data";
import type { PageProps } from "./PerformancePage";

const PLATFORM_LABEL: Record<AdPlatform, string> = { meta: "Meta", google: "Google" };
const pct = (v?: number) => (v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);

/** Where the numbers come from and how fresh they are. */
export function SourcesPage({ overview: d, report }: PageProps) {
  return (
    <div className="space-y-5">
      <Sources data={d} />
      {d.meta.configured && (
        <section className="rounded-xl border border-line bg-surface p-4 shadow-xs">
          <h2 className="mb-1 text-base font-semibold text-fg">Audience, ad copy and pictures</h2>
          <InsightsNote state={report.insights} empty={false} configured={!!Object.keys(report.insights.accounts).length || d.meta.configured} />
        </section>
      )}
      {d.normalization.platforms.length > 0 && (
        <section>
          <h2 className="text-base font-semibold text-fg">How ads are scored</h2>
          <p className="mt-0.5 text-xs text-fg-muted">Winner and loser flags compare an ad with the others on its own platform and account over the last 30 days, by hook, hold, click rate and cost per result. Lead campaigns are judged by cost per lead, sales campaigns by cost per purchase and ROAS.</p>
          <PlatformStrip report={d.normalization} currency={report.currency} />
        </section>
      )}
    </div>
  );
}

export function Sources({ data }: { data: PerformanceOverview }) {
  const client = useQueryClient();
  const byPlatform = (p: AdPlatform) => data.accounts.filter((a) => a.platform === p);
  const lastImport = data.imports[0];
  const [manageMeta, setManageMeta] = useState(false);
  const metaAccounts = byPlatform("meta");
  const metaConnected = metaAccounts.filter((a) => a.status === "connected");
  const metaErrors = (data.lastReport?.accounts ?? []).filter((a) => a.status === "error" && a.accountId.startsWith("meta"));
  const lastMetaSync = metaConnected.map((a) => a.lastSyncAt).filter(Boolean).sort().at(-1);
  const metaEnabled = data.meta.connections.filter((c) => c.enabled);
  const metaLabel = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const google = byPlatform("google");
  const googleConnected = google.filter((a) => a.status === "connected");
  const googleErrors = (data.lastReport?.accounts ?? []).filter((a) => a.status === "error" && a.accountId.startsWith("google"));
  const lastGoogleSync = googleConnected.map((a) => a.lastSyncAt).filter(Boolean).sort().at(-1);

  async function toggleNightly(enabled: boolean) {
    try {
      await api.performanceSettings({ nightlyEnabled: enabled });
      await client.invalidateQueries({ queryKey: keys.performance });
      toast.success(enabled ? "Nightly sync on · runs after 03:00" : "Nightly sync off");
    } catch (err) { toast.error("Couldn't save", { description: errorMessage(err) }); }
  }

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <SourceCard icon={<FolderInput />} title="CSV inbox" tone={data.inbox.files.length ? "success" : "neutral"}
        status={data.inbox.files.length ? `${data.inbox.files.length} file${data.inbox.files.length > 1 ? "s" : ""}` : "Empty"}
        detail={<><span className="font-mono text-xs">{data.inbox.dir}/</span>{lastImport ? ` · last import ${relativeTime(lastImport.importedAt)}` : ""}</>} />
      <SourceCard icon={<BarChart3 />} title="Meta Ads" data-testid="perf-meta-card"
        tone={metaErrors.length ? "danger" : metaConnected.length ? "success" : metaAccounts.length ? "info" : data.meta.configured ? "warning" : "neutral"}
        status={metaErrors.length ? "Sync error" : metaConnected.length ? `${metaLabel(metaConnected.length, "account")} connected` : data.meta.configured ? "Configured · not synced yet" : metaAccounts.length ? `${metaLabel(metaAccounts.length, "account")} via CSV` : "Not connected"}
        detail={metaErrors.length ? metaErrors.map((a) => `${a.connectionLabel ? `${a.connectionLabel} · ` : ""}${a.name}: ${a.error}`).join(" · ")
          : metaConnected.length ? `${metaEnabled.length > 1 ? `${metaLabel(metaEnabled.length, "connection")} · ` : ""}${metaConnected.map((a) => a.name).join(", ")}${lastMetaSync ? ` · synced ${relativeTime(lastMetaSync)}` : ""}`
          : data.meta.configured ? `${metaEnabled.map((c) => c.label).join(", ")} · accounts ${data.meta.accountIds.join(", ")} · click Sync now to backfill 90 days`
          : metaAccounts.length ? metaAccounts.map((a) => a.name).join(", ")
          : "Add a connection (token + ad accounts) per business, or use CSV exports."}
        footer={
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
            <Button variant="ghost" size="sm" onClick={() => setManageMeta(true)} data-testid="perf-meta-manage"><KeyRound /> {data.meta.connections.length ? `Manage ${metaLabel(data.meta.connections.length, "connection")}` : "Add connection"}</Button>
            {data.meta.configured && (
              <span className="flex items-center gap-2 text-xs text-fg-muted">
                <span>
                  Nightly sync after {String(data.nightly.hour).padStart(2, "0")}:00
                  {data.nightly.lastRun ? ` · last ${data.nightly.lastRun}${data.nightly.lastResult && data.nightly.lastResult !== "ok" ? " (failed)" : ""}` : ""}
                </span>
                <Switch id="perf-nightly" label="Nightly sync" checked={data.nightly.enabled} onCheckedChange={toggleNightly} />
              </span>
            )}
          </div>
        } />
      {manageMeta && <MetaConnectionsDialog open onOpenChange={(o) => { if (!o) setManageMeta(false); }} data={data} />}
      <SourceCard icon={<BarChart3 />} title="Google Ads" data-testid="perf-google-card"
        tone={googleErrors.length ? "danger" : googleConnected.length ? "success" : google.length ? "info" : data.google.configured ? "warning" : "neutral"}
        status={googleErrors.length ? "Sync error" : googleConnected.length ? `${googleConnected.length} account${googleConnected.length > 1 ? "s" : ""} connected` : data.google.configured ? "Configured · not synced yet" : google.length ? `${google.length} account${google.length > 1 ? "s" : ""} via CSV` : "Not connected"}
        detail={googleErrors.length ? googleErrors.map((a) => `${a.name}: ${a.error}`).join(" · ")
          : googleConnected.length ? `${googleConnected.map((a) => a.name).join(", ")}${lastGoogleSync ? ` · synced ${relativeTime(lastGoogleSync)}` : ""} · view rate stands in for hook rate`
          : data.google.configured ? `Customers ${data.google.customerIds.join(", ")}${data.google.loginCustomerId ? ` via MCC ${data.google.loginCustomerId}` : ""} · click Sync now to backfill 90 days`
          : google.length ? google.map((a) => a.name).join(", ")
          : "Set GOOGLE_ADS_DEVELOPER_TOKEN, client id/secret, refresh token and GOOGLE_ADS_CUSTOMER_IDS in .env, or use CSV exports."} />
    </div>
  );
}

function SourceCard({ icon, title, status, detail, tone, footer, ...rest }: { icon: React.ReactNode; title: string; status: string; detail: React.ReactNode; tone: "neutral" | "success" | "info" | "warning" | "danger"; footer?: React.ReactNode; "data-testid"?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-xs" {...rest}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm font-semibold text-fg [&_svg]:size-4 [&_svg]:text-fg-muted">{icon}{title}</span>
        <Badge tone={tone} dot>{status}</Badge>
      </div>
      <p className="mt-2 line-clamp-2 text-xs text-fg-muted" title={typeof detail === "string" ? detail : undefined}>{detail}</p>
      {footer}
    </div>
  );
}

/** Per-platform means. Raw hook rates differ by construction (Google uses view rate); percentiles should sit near 50% on every platform. */
function PlatformStrip({ report, currency }: { report: NormalizationReport; currency: string }) {
  return (
    <div className="mt-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-xs" data-testid="perf-platforms">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {report.platforms.map((p) => (
          <div key={p.platform} className="tabular flex flex-wrap items-baseline gap-x-3 text-xs text-fg-muted">
            <span className="text-sm font-semibold text-fg">{PLATFORM_LABEL[p.platform]}</span>
            <span>{p.ads} ads · {p.eligible} eligible · {p.winners} winner{p.winners === 1 ? "" : "s"}</span>
            <span title={p.hookRateNote}>hook {pct(p.meanHookRate)}</span>
            <span title={p.holdRateNote}>hold {pct(p.meanHoldRate)}</span>
            <span>CTR {pct(p.meanCtr)}</span>
            <span title="Per lead or per purchase, whichever the campaigns aim for">cost per result {show(p.meanCpa, "money2", currency)}</span>
            <span title="Mean percentile; ≈50% means this platform is neither favoured nor penalised">rank {pct(p.meanPercentile)}</span>
          </div>
        ))}
        <Badge tone={report.balanced ? "success" : "warning"} dot className="ml-auto">{report.balanced ? "Platforms ranked separately" : "Ranking looks unbalanced"}</Badge>
      </div>
      {report.notes.length > 0 && <p className="mt-1.5 text-xs text-fg-muted">{report.notes.join(" ")}</p>}
    </div>
  );
}
