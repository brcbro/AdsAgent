import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { FileQuestion } from "lucide-react";
import { useProject } from "@/lib/queries";
import { useHotkeys, useMediaQuery } from "@/lib/hooks";
import { cn } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/primitives";
import { AvatarPickerDialog } from "./AvatarPickerDialog";
import { EditorHeader } from "./EditorHeader";
import { Stage } from "./Stage";
import { Inspector } from "./Inspector";
import { StudioContext, type StudioState } from "./studio-context";
import { VideosPage } from "./VideosPage";
import { useProjectDraft } from "./useProjectDraft";
import { useRenderActions } from "./useRenderActions";
import { useVideoVersion } from "./useVideoVersion";

/** /studio lists every video; /studio/<id> edits one. */
export function StudioPage() {
  const { projectId } = useParams();
  return projectId ? <ProjectWorkspace key={projectId} projectId={projectId} /> : <VideosPage />;
}

function ProjectWorkspace({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  const query = useProject(projectId);
  const project = query.data;
  const draft = useProjectDraft(project);
  const actions = useRenderActions(project, draft);
  const videoVersion = useVideoVersion(project);
  const [adjustingCaptions, setAdjustingCaptions] = useState(false);
  const [inspectorTab, setInspectorTab] = useState("script");
  const [pickingPresenter, setPickingPresenter] = useState(false);
  const [selectedOverlay, setSelectedOverlay] = useState<string | null>(null);
  const wide = useMediaQuery("(min-width: 1024px)");

  useHotkeys({
    "mod+s": () => void draft.saveNow(),
    "mod+enter": () => {
      // Not while a render is starting/stopping or a dialog (spend confirm, pickers, versions) is open.
      if (actions.running || document.querySelector("[role=dialog][data-state=open],[role=alertdialog][data-state=open]")) return;
      void actions.run(actions.primary);
    },
  });

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y. Text fields keep the browser's own undo.
  const { undo, redo, busy } = draft;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (key !== "z" && key !== "y") || busy) return;
      const el = e.target as HTMLElement;
      const textField = el.isContentEditable || el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !["range", "checkbox", "radio"].includes((el as HTMLInputElement).type));
      if (textField || document.querySelector("[role=dialog][data-state=open],[role=alertdialog][data-state=open]")) return;
      e.preventDefault();
      if (key === "y" || e.shiftKey) redo(); else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, busy]);

  useEffect(() => { if (project?.status !== "done") setAdjustingCaptions(false); }, [project?.status]);

  const value = useMemo<StudioState | null>(() => project ? ({
    project, draft, actions, videoVersion, adjustingCaptions, setAdjustingCaptions, inspectorTab, setInspectorTab,
    selectedOverlay, setSelectedOverlay,
    openPresenterPicker: () => { setInspectorTab("presenter"); setPickingPresenter(true); },
  }) : null, [project, draft, actions, videoVersion, adjustingCaptions, inspectorTab, selectedOverlay]);

  if (query.isError) {
    return (
      <EmptyState
        className="h-full"
        icon={<FileQuestion />}
        title="Video not found"
        description="It may have been archived, or the link is out of date."
        action={<Button variant="primary" onClick={() => navigate("/studio")}>All videos</Button>}
      />
    );
  }
  if (!value || !draft.draft) return <StudioSkeleton />;

  return (
    <StudioContext.Provider value={value}>
      <div className="flex h-full min-h-0 flex-col">
        <EditorHeader />
        <div className={cn("relative flex min-h-0 flex-1", wide ? "flex-row-reverse" : "flex-col overflow-y-auto")}>
          <Stage />
          <Inspector />
        </div>
      </div>
      <AvatarPickerDialog open={pickingPresenter} onOpenChange={setPickingPresenter} />
    </StudioContext.Provider>
  );
}

function StudioSkeleton() {
  return (
    <div className="flex min-h-0 flex-1" aria-busy="true" aria-label="Loading project">
      <div className="flex flex-1 flex-col gap-3 p-4">
        <Skeleton className="h-9 w-72" />
        <Skeleton className="flex-1 rounded-xl" />
      </div>
      <div className="hidden w-[380px] flex-col gap-3 border-l border-line bg-surface p-4 lg:flex">
        <Skeleton className="h-16" />
        <Skeleton className="h-9" />
        <Skeleton className="h-40" />
        <Skeleton className="h-24" />
      </div>
    </div>
  );
}
