import { AlertTriangle, Check, RotateCw, Square } from "lucide-react";
import { cn } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/primitives";
import { useStudio } from "./studio-context";
import { VideoPlayer } from "./VideoPlayer";
import { RenderProgress } from "./RenderProgress";
import { changesSinceRender, losesPresenter, needsNewRecording } from "./renderChanges";

/** The video itself, with its timeline. */
export function Stage() {
  return (
    <section className="flex min-h-[640px] min-w-0 flex-1 flex-col bg-bg lg:min-h-0" aria-label="Preview">
      <OutOfDateNotice />
      <div className="relative flex min-h-0 flex-1 p-3">
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl bg-stage shadow-md ring-1 ring-black/5"><StageBody /></div>
      </div>
    </section>
  );
}

/** Says when the finished video no longer matches the settings, and warns before an update would drop the presenter. */
function OutOfDateNotice() {
  const { project, draft, actions } = useStudio();
  if (draft.busy) return null;
  if (losesPresenter(project, draft.draft)) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warning/30 bg-warning-subtle px-4 py-2 text-sm text-fg">
        <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden />
        <span className="min-w-0 flex-1">This video shows a presenter, but it is now set to <strong className="font-semibold">voice only</strong>. Updating it will replace the presenter with B-roll.</span>
        <Button size="sm" variant="secondary" onClick={() => draft.update({ videoFormat: "avatar_broll" })}>Keep the presenter</Button>
      </div>
    );
  }
  const changes = changesSinceRender(project, draft.draft);
  if (!changes.length) return null;
  return (
    <div role="status" className="border-b border-line bg-accent-subtle px-4 py-2 text-sm text-fg">
      You changed: <strong className="font-semibold">{changes.join(", ")}</strong>.{" "}
      {needsNewRecording(project, draft.draft)
        ? <>The voice has to be recorded again for this: click <strong className="font-semibold">Record again</strong>. You are asked before credits are used.</>
        : <>Click <strong className="font-semibold">{actions.copy(actions.primary).label}</strong> when you are done.</>}
    </div>
  );
}

function StageBody() {
  const { project, actions, draft } = useStudio();
  if (draft.busy) return <RenderProgress />;
  if (project.status === "done") return <VideoPlayer />;
  if (project.status === "error") {
    return (
      <EmptyState
        dark
        className="m-auto"
        icon={<AlertTriangle className="text-red-400" />}
        title="The video couldn't be made"
        description={<span className="line-clamp-4 font-mono text-xs">{project.error || "No error details were recorded."}</span>}
        action={
          <Button variant="primary" disabled={!!actions.reasons[actions.primary]} onClick={() => actions.run(actions.primary)}>
            <RotateCw /> Try again
          </Button>
        }
      />
    );
  }
  if (project.hasSourceClip) return <VideoPlayer sourceClip />;
  return <SetupChecklist />;
}

/** A new video: the three things to do, in order, each with the button that does it. */
function SetupChecklist() {
  const { draft, actions, setInspectorTab, openPresenterPicker } = useStudio();
  const d = draft.draft!;
  const voiceOnly = d.videoFormat === "broll_voiceover";
  const hasScript = !!d.scriptDe?.trim();
  const hasPresenter = voiceOnly || !!d.avatar?.heygenAvatarId;
  const create = actions.primary;
  const reason = actions.reasons[create];
  const steps = [
    { title: "Write the script", text: hasScript ? `${d.scriptDe!.trim().split(/\s+/).length} words` : "What should the video say?", done: hasScript,
      button: hasScript ? "Edit" : "Write it", run: () => { setInspectorTab("script"); setTimeout(() => document.getElementById("script")?.focus(), 50); } },
    { title: "Choose who speaks", text: voiceOnly ? "Voice only, no presenter" : hasPresenter ? d.avatar.name ?? "Presenter chosen" : "Their own voice comes with them.", done: hasPresenter,
      button: hasPresenter ? "Change" : "Choose a presenter", run: voiceOnly ? () => setInspectorTab("presenter") : openPresenterPicker },
    { title: "Create the video", text: reason && hasScript && hasPresenter ? reason : "You are asked before any credits are used.", done: false,
      button: "Create", run: () => void actions.run(create), disabled: !!reason },
  ];
  const next = steps.findIndex((s) => !s.done);
  return (
    <div className="m-auto w-full max-w-md p-5 text-white animate-fade-in">
      <h2 className="text-lg font-semibold">Three steps to your video</h2>
      <ol className="mt-4 space-y-2">
        {steps.map((s, i) => (
          <li key={s.title} className={cn("flex items-center gap-3 rounded-xl border p-3", i === next ? "border-white/30 bg-white/10" : "border-white/10")}>
            <span className={cn("grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold", s.done ? "bg-success text-white" : i === next ? "bg-accent text-accent-fg" : "bg-white/10 text-white/70")}>
              {s.done ? <Check className="size-4" aria-label="Done" /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{s.title}</div>
              <div className="text-xs text-white/70">{s.text}</div>
            </div>
            <Button size="sm" variant={i === next ? "primary" : "on-dark"} disabled={s.disabled} onClick={s.run}>{s.button}</Button>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-xs text-white/60">Captions, music, text and logo can be changed at any time without using credits.</p>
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
