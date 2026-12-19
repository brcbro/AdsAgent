import { useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, ChevronDown, CircleCheck, Download, History, Play, Redo2, Undo2, Wand2 } from "lucide-react";
import { cn, PROJECT_STATUS } from "@/lib/format";
import { Button, DisabledReason, IconButton } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { Badge, Spinner } from "@/components/ui/primitives";
import { useStudio } from "./studio-context";
import { ASPECT_OPTIONS } from "./aspects";
import { ReviewDialog } from "./ReviewDialog";
import { VersionsDialog } from "./VersionsDialog";
import { changesSinceRender, losesPresenter } from "./renderChanges";

/**
 * One row for the whole video: what it is called, undo, format, history, and the next step. Exactly one button is
 * highlighted: create the video, update it after edits, or review and download it when it is up to date.
 */
export function EditorHeader() {
  const { project, draft } = useStudio();
  const [history, setHistory] = useState(false);
  const d = draft.draft!;
  const status = PROJECT_STATUS[project.status] ?? PROJECT_STATUS.draft;
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-2 border-b border-line bg-surface px-3 py-2" aria-label="Video">
      <Link to="/studio" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-fg-muted hover:bg-subtle hover:text-fg">
        <ArrowLeft className="size-4" aria-hidden /> All videos
      </Link>
      <span className="h-5 w-px bg-line" aria-hidden />
      <h1 className="sr-only">{d.title || project.id}</h1>
      <input
        id="project-title"
        aria-label="Video name"
        title="Click to rename"
        value={d.title}
        maxLength={160}
        disabled={draft.busy}
        placeholder="Untitled video"
        onChange={(e) => draft.update({ title: e.target.value })}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        className="h-9 min-w-32 flex-1 truncate rounded-md border border-transparent bg-transparent px-2 text-base font-semibold text-fg outline-none hover:border-line focus:border-accent focus:ring-3 focus:ring-accent/15"
      />
      {project.status !== "done" && <Badge tone={status.tone} dot pulse={draft.busy}>{status.label}</Badge>}
      <SaveIndicator />
      <div className="flex">
        <IconButton label="Undo (Ctrl+Z)" size="icon-sm" disabled={!draft.canUndo} onClick={draft.undo}><Undo2 /></IconButton>
        <IconButton label="Redo (Ctrl+Shift+Z)" size="icon-sm" disabled={!draft.canRedo} onClick={draft.redo}><Redo2 /></IconButton>
      </div>
      <Menu
        trigger={<Button size="sm" variant="secondary" disabled={draft.busy} aria-label={`Format: ${d.aspectRatio ?? "16:9"}`}>{d.aspectRatio ?? "16:9"} <ChevronDown /></Button>}
        items={ASPECT_OPTIONS.map((o) => ({
          label: o.label, description: o.title, onSelect: () => draft.update({ aspectRatio: o.value }),
          icon: <span className={cn("size-1.5 rounded-full", o.value === (d.aspectRatio ?? "16:9") ? "bg-accent" : "bg-transparent")} />,
        }))}
      />
      <Button size="sm" variant="secondary" onClick={() => setHistory(true)}><History /> History</Button>
      <VersionsDialog open={history} onOpenChange={setHistory} />
      <NextStep />
    </header>
  );
}

function NextStep() {
  const { project, draft, actions } = useStudio();
  const [reviewing, setReviewing] = useState(false);
  const done = project.status === "done";
  const changed = changesSinceRender(project, draft.draft).length > 0 || losesPresenter(project, draft.draft);
  const primary = actions.primary;
  const finished = done && !changed;

  if (draft.busy) return <span className="inline-flex h-9 items-center gap-2 px-2 text-sm font-medium text-fg-muted"><Spinner className="size-4" /> Working on it…</span>;
  const others = (["avatar", "apply"] as const).filter((a) => a !== primary && !actions.reasons[a]);
  return (
    <div className="flex items-center gap-2">
      <div className="flex">
        <DisabledReason reason={actions.reasons[primary]}>
          <Button variant={finished ? "secondary" : "primary"} className={others.length ? "rounded-r-none" : undefined}
            disabled={!!actions.reasons[primary]} loading={actions.running === primary} title={actions.copy(primary).description} onClick={() => actions.run(primary)}>
            {primary === "apply" ? <Wand2 /> : <Play className="fill-current" />} {actions.copy(primary).label}
          </Button>
        </DisabledReason>
        {others.length > 0 && (
          <Menu
            className="w-80"
            trigger={<Button variant={finished ? "secondary" : "primary"} className="-ml-px rounded-l-none border-l border-l-white/25 px-2" aria-label="More render options"><ChevronDown /></Button>}
            items={others.map((a) => ({
              label: actions.copy(a).label,
              description: a === "apply" && primary === "avatar" ? "Keeps the current recording: new words are not spoken. No credits." : actions.copy(a).description, icon: a === "avatar" ? <Play /> : <Wand2 />, onSelect: () => actions.run(a),
            }))}
          />
        )}
      </div>
      {done && (
        <Button variant={finished ? "primary" : "secondary"} onClick={() => setReviewing(true)} data-testid="review-button">
          {finished && project.approved ? <><CircleCheck /> Approved · Download</> : <><Download /> Review & download</>}
        </Button>
      )}
      <ReviewDialog open={reviewing} onOpenChange={setReviewing} />
    </div>
  );
}

function SaveIndicator() {
  const { draft } = useStudio();
  const state = draft.saveState;
  return (
    <div className="flex h-5 shrink-0 items-center gap-2 px-1 text-xs" aria-live="polite">
      {state === "saving" ? <span className="flex items-center gap-1.5 text-fg-muted"><Spinner className="size-3" /> Saving…</span>
        : state === "dirty" ? <span className="text-fg-muted">Saving soon…</span>
        : state === "error" ? <span className="flex items-center gap-1.5 text-danger"><span className="size-1.5 rounded-full bg-danger" /> Couldn't save</span>
        : <span className="text-fg-muted">All changes saved</span>}
      {state === "error" && !draft.busy && <button type="button" className="font-medium text-accent hover:underline" onClick={() => void draft.saveNow()}>Retry</button>}
    </div>
  );
}
