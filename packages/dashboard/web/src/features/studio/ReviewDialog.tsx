import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CircleCheck, Download, FileText, Link2, MessageSquareWarning } from "lucide-react";
import { api, errorMessage, exportUrl, videoUrl } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { useReviewerName } from "@/lib/me";
import { copyText } from "@/lib/hooks";
import { keys, usePresets } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Hint, Input, Label, Textarea } from "@/components/ui/primitives";
import { useStudio } from "./studio-context";
import { changesSinceRender } from "./renderChanges";

/**
 * The last step: approve the finished video and download it, or say what should change. Only an approved video can be
 * downloaded, and an updated video needs a new approval. The name is the signed-in person's, or the one entered here.
 */
export function ReviewDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { project, draft, videoVersion } = useStudio();
  const client = useQueryClient();
  const presets = usePresets().data ?? [];
  const { by, setBy, fixed, remember } = useReviewerName();
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<"approved" | "changes_requested" | null>(null);
  const approved = project.approved === true;
  const last = project.approval;
  const current = !!last && last.renderAt === project.renderedAt;
  const missing = changesSinceRender(project, draft.draft);
  const fileName = `${project.exportName || draft.draft?.title || project.id}.mp4`;

  function download() {
    const preset = presets.find((p) => p.id === project.captions?.presetId);
    // Learning log only; the download itself must not depend on it.
    api.logDownload(project.id, {
      projectId: project.id, title: project.title, captionPreset: project.captions?.presetId, captionMode: preset?.mode,
      avatarId: project.avatar?.heygenAvatarId, avatarName: project.avatar?.name, scriptPreview: project.scriptDe?.slice(0, 200),
      playbackSpeed: project.outputSpeed ?? 1, bottomPercent: project.captions?.bottomPercent, fontSize: project.captions?.fontSize,
    }).catch(() => toast.warning("Download started, but it wasn't recorded in the learning log."));
    const a = document.createElement("a");
    a.href = exportUrl(project.id);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function submit(state: "approved" | "changes_requested") {
    setBusy(state);
    try {
      remember();
      const { project: next, exported } = await api.review(project.id, { state, by: by.trim(), comment: comment.trim() || undefined });
      client.setQueryData(keys.project(project.id), next);
      await client.invalidateQueries({ queryKey: keys.projects });
      setComment("");
      toast.success(state === "approved" ? "Approved" : "Changes requested", { description: exported ? `Also saved as ${exported}` : undefined });
      if (state === "approved") download();
      else onOpenChange(false);
    } catch (err) {
      toast.error("Couldn't save the review", { description: errorMessage(err) });
    } finally { setBusy(null); }
  }

  const askDisabled = !by.trim() || !comment.trim() || !!busy;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={approved ? "Approved and ready" : "Review and download"}
      description={approved ? fileName : "Watch the finished video once, then approve it to download it."}
      footer={<>
        <Button variant="secondary" className="mr-auto" disabled={askDisabled} loading={busy === "changes_requested"} onClick={() => void submit("changes_requested")}>
          <MessageSquareWarning /> Ask for changes
        </Button>
        {approved
          ? <Button variant="primary" onClick={download}><Download /> Download</Button>
          : <Button variant="primary" disabled={!by.trim() || !!busy} loading={busy === "approved"} onClick={() => void submit("approved")}><CircleCheck /> Approve and download</Button>}
      </>}>
      <div className="space-y-4">
        {missing.length > 0 && (
          <p role="alert" className="flex gap-2 rounded-lg border border-warning/30 bg-warning-subtle p-3 text-sm text-fg">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <span>Your latest edits ({missing.join(", ")}) are not in this video yet. Click Update video first if you want them in.</span>
          </p>
        )}
        <video src={videoUrl(project.id, videoVersion)} controls playsInline preload="metadata" aria-label="Finished video" className="mx-auto max-h-72 rounded-lg bg-black" />
        {last && (
          <div className="rounded-lg border border-line bg-bg p-3 text-sm" data-testid="last-review">
            <div className="font-medium text-fg">
              {last.state === "approved" ? "Approved" : "Changes requested"} by {last.by} · {dateTime(last.at)}
              {!current && <span className="text-fg-muted"> (an earlier version of this video)</span>}
            </div>
            {last.comment && <p className="mt-1 whitespace-pre-wrap text-fg-secondary">{last.comment}</p>}
          </div>
        )}
        <div>
          <Label htmlFor="review-by">Your name</Label>
          <Input id="review-by" value={by} readOnly={fixed} maxLength={80} placeholder="Who is approving this?" onChange={(e) => setBy(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="review-comment" hint="Only for asking for changes">What should change?</Label>
          <Textarea id="review-comment" value={comment} maxLength={2000} rows={2} placeholder="e.g. 0:07 the lips are out of sync" onChange={(e) => setComment(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3">
          <Hint className="mr-auto">File name: {fileName}</Hint>
          <button type="button" className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-muted hover:text-fg"
            onClick={async () => { if (await copyText(new URL(videoUrl(project.id), location.origin).href)) toast.success("Video link copied"); }}><Link2 className="size-3.5" /> Copy link</button>
          {project.outputFile && <button type="button" className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-muted hover:text-fg"
            onClick={async () => { if (await copyText(project.outputFile!)) toast.success("File location copied"); }}><FileText className="size-3.5" /> Copy file location</button>}
        </div>
      </div>
    </Dialog>
  );
}
