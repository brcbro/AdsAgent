import { useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, CircleCheck, Download, PencilLine, RotateCcw, Trophy } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage, exportUrl, videoUrl } from "@/lib/api";
import { cn, dateTime } from "@/lib/format";
import { useReviewerName } from "@/lib/me";
import { keys } from "@/lib/queries";
import type { AutopilotBrief, BriefVideo, BriefVideoState } from "@/lib/types";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Badge, Input, Label } from "@/components/ui/primitives";

const STATE: Record<BriefVideoState, { label: string; tone: "neutral" | "accent" | "success" | "warning" | "danger" | "info" }> = {
  waiting: { label: "In line", tone: "neutral" }, making: { label: "Being made", tone: "info" }, failed: { label: "Stopped", tone: "danger" },
  check: { label: "Check it", tone: "accent" }, changes: { label: "Changes requested", tone: "warning" }, ready: { label: "Ready for Meta", tone: "success" },
  live: { label: "Running on Meta", tone: "info" }, measured: { label: "Results in", tone: "success" }, missing: { label: "Archived", tone: "neutral" },
};
const pct = (v: number | undefined) => (v === undefined ? "–" : `${(v * 100).toFixed(1)}%`);
const eur = (v: number | undefined) => (v === undefined ? "–" : `€${Math.round(v).toLocaleString("en")}`);

/** One line on what happens now, and whether it needs a person. */
function headline(b: AutopilotBrief): { text: string; mine: boolean } {
  if (b.status === "skipped") return { text: `Rejected${b.skippedReason ? `: ${b.skippedReason}` : ""}`, mine: false };
  const count = (...states: BriefVideoState[]) => b.videos.filter((v) => states.includes(v.state)).length;
  const many = (n: number) => `${n} video${n === 1 ? "" : "s"}`;
  if (count("failed")) return { text: `${many(count("failed"))} stopped and need${count("failed") === 1 ? "s" : ""} a look`, mine: true };
  if (count("check")) return { text: `${many(count("check"))} to check`, mine: true };
  if (count("waiting", "making")) return { text: `Making ${many(count("waiting", "making"))}`, mine: false };
  if (count("ready")) return { text: `${many(count("ready"))} to put on Meta`, mine: true };
  if (b.results) return { text: b.results.summary, mine: false };
  if (count("live")) return { text: "Running on Meta. Results arrive with the nightly sync.", mine: false };
  return { text: b.videos.length ? "Nothing to do" : "No videos", mine: false };
}

/** A decided brief: its videos from production to results. */
export function RoundCard({ brief, defaultOpen, onChanged }: { brief: AutopilotBrief; defaultOpen: boolean; onChanged: () => Promise<unknown> }) {
  const [open, setOpen] = useState(defaultOpen);
  const [checking, setChecking] = useState<BriefVideo | null>(null);
  const now = headline(brief);
  const results = brief.videos.filter((v) => v.result);

  async function retry(v: BriefVideo) {
    try { await api.jobAction(v.jobId!, "retry"); await onChanged(); }
    catch (err) { toast.error("Couldn't try again", { description: errorMessage(err) }); }
  }

  return (
    <article className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs" data-testid="round">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 p-4 text-left hover:bg-subtle">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-fg">Brief {brief.number}: {brief.title}</span>
          <span className={cn("mt-0.5 block text-sm", now.mine ? "font-medium text-accent" : "text-fg-muted")}>{now.text}</span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-fg-muted transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="space-y-4 border-t border-line p-4">
          {brief.videos.some((v) => v.state === "ready") && (
            <p className="rounded-lg border border-info/20 bg-info-subtle p-3 text-sm text-fg" data-testid="meta-help">
              Download the videos and upload them in Meta Ads Manager with their <strong className="font-semibold">file names unchanged</strong>. You can name the ads as you like: the code in the file name tells the app which results belong to which hook.
            </p>
          )}
          {brief.status === "skipped"
            ? <ul className="space-y-1 text-sm text-fg-secondary">{brief.hooks.map((h) => <li key={h.text}>{h.text}</li>)}</ul>
            : (
              <ul className="divide-y divide-line">
                {brief.videos.map((v) => (
                  <li key={v.projectId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0" data-testid="round-video">
                    <div className="min-w-0 flex-1 basis-64">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-fg">{v.label}</span>
                        <Badge tone={STATE[v.state].tone} dot pulse={v.state === "making"}>{STATE[v.state].label}</Badge>
                        {brief.results?.best === v.projectId && results.length > 1 && <Badge tone="success"><Trophy className="size-3" aria-hidden /> Best</Badge>}
                      </div>
                      <p className="mt-1 text-sm text-fg-secondary">{v.hook}</p>
                      {v.detail && <p className="mt-1 text-xs text-fg-muted">{v.detail}</p>}
                      {v.error && <p className="mt-1 text-xs text-danger">{v.error}</p>}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {v.state === "check" && <Button size="sm" variant="primary" onClick={() => setChecking(v)}>Watch and approve</Button>}
                      {v.state === "ready" && <a className={buttonClass("primary", "sm")} href={exportUrl(v.projectId)} download={v.fileName}><Download /> Download</a>}
                      {v.canRetry && <Button size="sm" onClick={() => void retry(v)} title="Work that is already done and paid for is reused where possible"><RotateCcw /> Try again</Button>}
                      {v.state !== "missing" && v.state !== "waiting" && v.state !== "making" && <Link className={buttonClass("ghost", "sm")} to={`/studio/${v.projectId}`}><PencilLine /> Edit</Link>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          {results.length > 0 && (
            <div className="overflow-x-auto">
              {now.text !== brief.results!.summary && <p className="mb-2 text-sm text-fg">{brief.results!.summary}</p>}
              <table className="w-full min-w-[30rem] text-sm">
                <thead><tr className="border-b border-line text-left text-xs text-fg-muted"><th className="py-1.5 font-medium">Hook</th><th className="text-right font-medium">Watched 3 s</th><th className="text-right font-medium">Clicked</th><th className="text-right font-medium">Per result</th><th className="text-right font-medium">Spent</th><th className="text-right font-medium">Times shown</th></tr></thead>
                <tbody className="tabular">
                  {results.map(({ projectId, result: r }) => (
                    <tr key={projectId} className={cn("border-b border-line last:border-b-0", brief.results?.best === projectId && "font-semibold text-fg")}>
                      <td className="py-1.5">{r!.label}{!r!.settled && <span className="font-normal text-fg-muted"> (too early)</span>}</td>
                      <td className="text-right">{pct(r!.hookRate)}</td><td className="text-right">{pct(r!.ctr)}</td><td className="text-right">{eur(r!.cpa)}</td><td className="text-right">{eur(r!.spend)}</td><td className="text-right">{Math.round(r!.impressions).toLocaleString("en")}</td>
                    </tr>
                  ))}
                  <tr className="text-fg-muted"><td className="py-1.5">Your ads on average</td><td className="text-right">{pct(brief.results!.average.hookRate)}</td><td className="text-right">{pct(brief.results!.average.ctr)}</td><td /><td /><td /></tr>
                </tbody>
              </table>
            </div>
          )}
          {brief.approvedAt && <p className="text-xs text-fg-muted">Brief approved by {brief.approvedBy} · {dateTime(brief.approvedAt)}</p>}
        </div>
      )}
      {checking && <CheckDialog video={checking} title={`${brief.title}, ${checking.label}`} onClose={() => setChecking(null)} onChanged={onChanged} />}
    </article>
  );
}

/** The second check: the finished video, before it can be downloaded for Meta. */
function CheckDialog({ video, title, onClose, onChanged }: { video: BriefVideo; title: string; onClose: () => void; onChanged: () => Promise<unknown> }) {
  const client = useQueryClient();
  const { by, setBy, fixed, remember } = useReviewerName();
  const [busy, setBusy] = useState(false);

  async function approve() {
    setBusy(true);
    try {
      remember();
      await api.review(video.projectId, { state: "approved", by: by.trim() });
      await Promise.all([onChanged(), client.invalidateQueries({ queryKey: keys.projects }), client.invalidateQueries({ queryKey: keys.project(video.projectId) })]);
      toast.success("Approved. It can go to Meta now.");
      onClose();
    } catch (err) { toast.error("Couldn't approve the video", { description: errorMessage(err) }); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={title} description="Watch it once to the end. Something off? Open it in the editor and change it there."
      footer={<>
        <Link className={buttonClass("secondary", "md", "mr-auto")} to={`/studio/${video.projectId}`}><PencilLine /> Open in the editor</Link>
        <Button variant="primary" disabled={!by.trim()} loading={busy} onClick={() => void approve()}><CircleCheck /> Approve video</Button>
      </>}>
      <div className="space-y-4">
        <video src={videoUrl(video.projectId)} controls playsInline preload="metadata" aria-label="Finished video" className="mx-auto max-h-96 rounded-lg bg-black" />
        {video.error && <p className="text-sm text-danger">{video.error}</p>}
        <div><Label htmlFor="check-by">Your name</Label><Input id="check-by" value={by} readOnly={fixed} maxLength={80} placeholder="Who is approving this?" onChange={(e) => setBy(e.target.value)} /></div>
      </div>
    </Dialog>
  );
}
