import { useState } from "react";
import { SafeImage } from "@/components/ui/safe-image";
import { toast } from "sonner";
import { Undo2, Redo2, AlertTriangle, CircleCheck, Copy, Download, MessageSquareWarning, ShieldCheck, FileText, History, Link2, MoveVertical, RotateCw, Square, UserRound, Wand2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api, errorMessage, exportUrl, videoUrl } from "@/lib/api";
import { cn, dateTime, PROJECT_STATUS } from "@/lib/format";
import { copyText } from "@/lib/hooks";
import { keys, usePresets } from "@/lib/queries";
import { Dialog } from "@/components/ui/dialog";
import type { AspectRatio } from "@/lib/types";
import { Button, IconButton } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { Badge, EmptyState, Hint, Input, Label, Segmented, Textarea } from "@/components/ui/primitives";
import { Tip } from "@/components/ui/tooltip";
import { useStudio } from "./studio-context";
import { ASPECT_OPTIONS, aspectCss } from "./aspects";
import { VersionsDialog } from "./VersionsDialog";
import { VideoPlayer } from "./VideoPlayer";
import { RenderProgress } from "./RenderProgress";
import { changesSinceRender, losesPresenter } from "./renderChanges";

export function Stage() {
  const { project, draft, adjustingCaptions, setAdjustingCaptions } = useStudio();
  const status = PROJECT_STATUS[project.status] ?? PROJECT_STATUS.draft;
  const aspect = draft.draft?.aspectRatio ?? "16:9";
  const done = project.status === "done";

  return (
    <section className="flex min-h-[520px] min-w-0 flex-1 flex-col bg-bg lg:min-h-0" aria-label="Preview">
      <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-4 py-2">
        <div className="mr-auto min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-lg font-semibold tracking-tight text-fg">{draft.draft?.title || project.id}</h1>
            <Badge tone={status.tone} dot pulse={draft.busy}>{status.label}</Badge>
          </div>
        </div>
        <div className="flex">
          <IconButton label="Undo (Ctrl+Z)" size="icon-sm" disabled={!draft.canUndo} onClick={draft.undo}><Undo2 /></IconButton>
          <IconButton label="Redo (Ctrl+Shift+Z)" size="icon-sm" disabled={!draft.canRedo} onClick={draft.redo}><Redo2 /></IconButton>
        </div>
        <Tip content="Video format for the next render">
          <span>
            <Segmented<AspectRatio>
              label="Video format"
              size="sm"
              value={aspect}
              disabled={draft.busy}
              onChange={(v) => draft.update({ aspectRatio: v })}
              options={ASPECT_OPTIONS}
            />
          </span>
        </Tip>
        {done && draft.draft?.captions?.presetId !== "none" && (
          <Button
            size="sm"
            variant={adjustingCaptions ? "primary" : "secondary"}
            aria-pressed={adjustingCaptions}
            onClick={() => setAdjustingCaptions(!adjustingCaptions)}
          >
            <MoveVertical /> {adjustingCaptions ? "Done adjusting" : "Adjust captions"}
          </Button>
        )}
        <VersionsButton />
        <ReviewButton />
        <ExportMenu />
      </div>

      <OutOfDateNotice />
      <div className="relative flex min-h-0 flex-1 p-3 sm:p-4">
        <div className="relative flex min-h-0 flex-1 overflow-hidden rounded-xl bg-stage shadow-md ring-1 ring-black/5">
          <StageBody />
        </div>
      </div>
    </section>
  );
}

/** Says when the video on screen no longer matches the settings, and warns before a render would drop the presenter. */
function OutOfDateNotice() {
  const { project, draft } = useStudio();
  if (draft.busy) return null;
  if (losesPresenter(project, draft.draft)) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warning/30 bg-warning-subtle px-4 py-2 text-sm text-fg">
        <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden />
        <span className="min-w-0 flex-1">This video shows a presenter, but the format is set to <strong className="font-semibold">B-roll + voiceover</strong>. The next render will replace the presenter with B-roll.</span>
        <Button size="sm" variant="secondary" onClick={() => draft.update({ videoFormat: "avatar_broll" })}>Keep the presenter</Button>
      </div>
    );
  }
  const changes = changesSinceRender(project, draft.draft);
  if (!changes.length) return null;
  return (
    <div role="status" className="border-b border-line bg-subtle px-4 py-2 text-sm text-fg-secondary">
      Edited since this render: {changes.join(", ")}. Render again to see it in the video.
    </div>
  );
}

function StageBody() {
  const { project, actions, draft } = useStudio();
  const aspect = draft.draft?.aspectRatio ?? "16:9";

  if (draft.busy) return <RenderProgress />;
  if (project.status === "done") return <VideoPlayer />;

  if (project.status === "error") {
    return (
      <EmptyState
        dark
        className="m-auto"
        icon={<AlertTriangle className="text-red-400" />}
        title="The last render failed"
        description={<span className="line-clamp-4 font-mono text-xs">{project.error || "No error details were recorded."}</span>}
        action={
          <Button variant="primary" disabled={!!actions.reasons[actions.primary]} onClick={() => actions.run(actions.primary)}>
            <RotateCw /> Try again: {actions.copy(actions.primary).short}
          </Button>
        }
      />
    );
  }

  if (project.hasSourceClip) return <VideoPlayer sourceClip />;

  // A voiceover video has no presenter to preview.
  const avatarImage = draft.draft?.videoFormat === "broll_voiceover" ? undefined : draft.draft?.avatar?.previewImageUrl;
  if (avatarImage) {
    return (
      <div className="m-auto flex h-full w-full flex-col items-center justify-center gap-4 p-6" style={{ containerType: "size" }}>
        <div
          className="overflow-hidden rounded-lg bg-black shadow-lg ring-1 ring-white/10"
          style={{ aspectRatio: aspectCss(aspect), height: aspect !== "16:9" ? "min(78cqh, 640px)" : undefined, width: aspect === "16:9" ? "min(86cqw, 900px)" : undefined }}
        >
          <SafeImage src={avatarImage} alt={`${draft.draft?.avatar?.name ?? "Avatar"} preview`} className="size-full object-cover"
            fallback={<div className="grid size-full place-items-center text-white/40"><UserRound className="size-10" aria-hidden /></div>} />
        </div>
        <p className="text-sm text-white/60">
          {aspect} · {draft.draft?.avatar?.name} — ready for <span className="text-white">{actions.copy(actions.primary).label}</span>
        </p>
      </div>
    );
  }

  return (
    <EmptyState
      dark
      className="m-auto"
      icon={<Wand2 />}
      title="Ready when you are"
      description="Write or paste your German script, then choose a HeyGen presenter — your own or from the HeyGen library. Its own voice is used automatically. The presenter delivers the hook; B-roll, captions and music carry the rest."
      action={<Button variant="primary" onClick={() => document.getElementById("avatar-change")?.click()}><UserRound /> Choose a presenter</Button>}
    />
  );
}

function VersionsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><History /> Versions</Button>
      <VersionsDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

/**
 * Release check before export: approve the current render or ask for changes. A new render needs a new approval.
 * There are no logins, so the reviewer types their name.
 */
function ReviewButton() {
  const { project } = useStudio();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [by, setBy] = useState(() => localStorage.getItem("reviewerName") ?? "");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<"approved" | "changes_requested" | null>(null);
  const done = project.status === "done";
  const current = project.approval && project.approval.renderAt === project.renderedAt ? project.approval : undefined;

  async function submit(state: "approved" | "changes_requested") {
    setBusy(state);
    try {
      localStorage.setItem("reviewerName", by.trim());
      const { project: next, exported } = await api.review(project.id, { state, by: by.trim(), comment: comment.trim() || undefined });
      client.setQueryData(keys.project(project.id), next);
      await client.invalidateQueries({ queryKey: keys.projects });
      toast.success(state === "approved" ? "Approved for export" : "Changes requested", { description: exported ? `Saved as ${exported}` : undefined });
      setComment("");
      setOpen(false);
    } catch (err) {
      toast.error("Couldn't save the review", { description: errorMessage(err) });
    } finally { setBusy(null); }
  }

  const label = !done ? "Review" : current?.state === "approved" ? "Approved" : current?.state === "changes_requested" ? "Changes requested" : "Needs review";
  const tip = !done ? "Render the video first"
    : current ? `${current.state === "approved" ? "Approved" : "Changes requested"} by ${current.by}, ${dateTime(current.at)}`
    : "This render has not been reviewed yet";
  return (
    <>
      <Tip content={tip}>
        <span>
          <Button size="sm" variant={current?.state === "approved" ? "secondary" : "primary"} disabled={!done} onClick={() => setOpen(true)} data-testid="review-button">
            {current?.state === "approved" ? <CircleCheck className="text-success" /> : current?.state === "changes_requested" ? <MessageSquareWarning /> : <ShieldCheck />} {label}
          </Button>
        </span>
      </Tip>
      <Dialog open={open} onOpenChange={setOpen} title="Review this render"
        description={`Only an approved render can be exported${project.exportName ? ` (as ${project.exportName}.mp4)` : ""}. A new render needs a new approval.`}
        footer={<>
          <Button variant="secondary" className="mr-auto" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="secondary" disabled={!by.trim() || !comment.trim() || !!busy} loading={busy === "changes_requested"} onClick={() => submit("changes_requested")}>
            <MessageSquareWarning /> Request changes
          </Button>
          <Button variant="primary" disabled={!by.trim() || !!busy} loading={busy === "approved"} onClick={() => submit("approved")}>
            <CircleCheck /> Approve
          </Button>
        </>}>
        <div className="space-y-4">
          {project.approval && (
            <div className="rounded-lg border border-line bg-bg p-3 text-sm" data-testid="last-review">
              <div className="font-medium text-fg">
                {project.approval.state === "approved" ? "Approved" : "Changes requested"} by {project.approval.by} · {dateTime(project.approval.at)}
                {!current && <span className="text-fg-muted"> (for an earlier render)</span>}
              </div>
              {project.approval.comment && <p className="mt-1 whitespace-pre-wrap text-fg-secondary">{project.approval.comment}</p>}
            </div>
          )}
          <div>
            <Label htmlFor="review-by">Reviewer</Label>
            <Input id="review-by" value={by} maxLength={80} placeholder="Your name" onChange={(e) => setBy(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="review-comment">Comment</Label>
            <Textarea id="review-comment" value={comment} maxLength={2000} rows={4}
              placeholder="e.g. 0:07 lips out of sync / 0:12 Rendite mispronounced" onChange={(e) => setComment(e.target.value)} />
            <Hint>Required when asking for changes. Format: timestamp, what is off (lips, skin, voice, gesture, cut, language).</Hint>
          </div>
        </div>
      </Dialog>
    </>
  );
}

function ExportMenu() {
  const { project, draft } = useStudio();
  const presets = usePresets().data ?? [];
  const done = project.status === "done" && project.approved === true;

  async function download() {
    const preset = presets.find((p) => p.id === project.captions?.presetId);
    // Learning log only; the download itself must not depend on it.
    api.logDownload(project.id, {
      projectId: project.id,
      title: project.title,
      captionPreset: project.captions?.presetId,
      captionMode: preset?.mode,
      avatarId: project.avatar?.heygenAvatarId,
      avatarName: project.avatar?.name,
      scriptPreview: project.scriptDe?.slice(0, 200),
      playbackSpeed: project.outputSpeed ?? 1,
      bottomPercent: project.captions?.bottomPercent,
      fontSize: project.captions?.fontSize,
    }).catch(() => toast.warning("Download started, but it wasn't recorded in the learning log."));
    const a = document.createElement("a");
    // Only the approved render, under its export name (the server checks the approval too).
    a.href = exportUrl(project.id);
    a.download = `${project.exportName || draft.draft?.title || project.id}.mp4`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  return (
    <div className="flex items-center">
      <Tip content={done ? `Download ${project.exportName ?? "the video"}.mp4` : project.status === "done" ? "Approve this render to export it" : "Render the video first"}>
        <span>
          <Button size="sm" variant="secondary" className="rounded-r-none" disabled={!done} onClick={download}>
            <Download /> Download
          </Button>
        </span>
      </Tip>
      <Menu
        trigger={<Button size="sm" variant="secondary" className="-ml-px rounded-l-none px-2" aria-label="More export options" disabled={!done}>
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
        </Button>}
        items={[
          { label: "Download MP4", icon: <Download />, onSelect: download },
          { label: "Copy output path", icon: <FileText />, disabled: !project.outputFile, description: project.outputFile ? undefined : "Available after the next render",
            onSelect: async () => { if (await copyText(project.outputFile!)) toast.success("Output path copied"); } },
          { label: "Copy video link", icon: <Link2 />, onSelect: async () => { if (await copyText(new URL(videoUrl(project.id), location.origin).href)) toast.success("Video link copied"); } },
          { label: "Copy project ID", icon: <Copy />, onSelect: async () => { if (await copyText(project.id)) toast.success("Project ID copied"); } },
        ]}
      />
    </div>
  );
}

export function StopButton({ className }: { className?: string }) {
  const { actions } = useStudio();
  return (
    <Button size="sm" variant="on-dark" className={cn("border border-white/15", className)} loading={actions.running === "stop"} onClick={actions.stop}>
      <Square className="fill-current" /> Stop render
    </Button>
  );
}
