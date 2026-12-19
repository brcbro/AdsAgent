import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { isBusy } from "@/lib/format";
import { pushScriptHistory } from "@/lib/prefs";
import { keys } from "@/lib/queries";
import { EDITABLE_FIELDS, type Project, type ProjectDraft } from "@/lib/types";

export type SaveState = "saved" | "dirty" | "saving" | "error";

function pickDraft(project: Project): ProjectDraft {
  const draft = {} as Record<string, unknown>;
  for (const field of EDITABLE_FIELDS) draft[field] = project[field];
  return draft as ProjectDraft;
}

const AUTOSAVE_MS = 800;

/** One undoable edit: only the fields it touched, so undo never reverts what a render or the server changed since. */
interface Edit { before: Partial<ProjectDraft>; after: Partial<ProjectDraft>; group: string; at: number }
const MAX_UNDO = 200;
/** Edits of the same kind this close together (typing, dragging a slider) are undone in one step. */
const GROUP_MS = 700;

const equal = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/*
 * Editor state for one project. Edits live in a local draft that is autosaved shortly after the
 * user stops typing; server refreshes (polling while rendering) only replace the draft when there
 * are no unsaved edits, so polling can never overwrite work in progress. Switching projects or
 * leaving the page flushes pending edits first.
 */
export function useProjectDraft(project: Project | undefined) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<ProjectDraft | null>(project ? pickDraft(project) : null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const draftFor = useRef<string | undefined>(project?.id);
  const draftRef = useRef(draft);
  const stateRef = useRef(saveState);
  draftRef.current = draft;
  stateRef.current = saveState;

  const busy = isBusy(project?.status);
  const undoStack = useRef<Edit[]>([]);
  const redoStack = useRef<Edit[]>([]);

  const persist = useCallback(async (id: string, snapshot: ProjectDraft, quiet = false) => {
    setSaveState((s) => (draftFor.current === id ? "saving" : s));
    try {
      const saved = await api.saveProject(id, snapshot);
      client.setQueryData(keys.project(id), saved);
      client.setQueryData<Project[]>(keys.projects, (list) => list?.map((p) => (p.id === id ? saved : p)));
      pushScriptHistory(id, snapshot.scriptDe);
      // Only mark clean if nothing changed while the request was in flight.
      if (draftFor.current === id) setSaveState(draftRef.current === snapshot ? "saved" : "dirty");
      return true;
    } catch (err) {
      if (draftFor.current === id) setSaveState("error");
      if (!quiet) toast.error("Couldn't save your changes", { description: errorMessage(err) });
      return false;
    }
  }, [client]);

  // Load a new project, or adopt a server refresh when there are no local edits.
  useEffect(() => {
    if (!project) return;
    if (draftFor.current !== project.id) {
      draftFor.current = project.id;
      undoStack.current = [];
      redoStack.current = [];
      setDraft(pickDraft(project));
      setSaveState("saved");
      return;
    }
    if (stateRef.current === "saved") setDraft(pickDraft(project));
  }, [project]);

  // Debounced autosave. Paused while rendering: the render request already carries the edits.
  useEffect(() => {
    if (saveState !== "dirty" || !draft || !draftFor.current || busy) return;
    const id = draftFor.current;
    const timer = setTimeout(() => void persist(id, draft), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [draft, saveState, busy, persist]);

  // Flush unsaved edits when switching to another project or leaving the Studio.
  useEffect(() => {
    const id = project?.id;
    return () => {
      // "error" too: a failed autosave still holds unsaved edits.
      if (id && (stateRef.current === "dirty" || stateRef.current === "error") && draftRef.current) void persist(id, draftRef.current);
    };
  }, [project?.id, persist]);

  // Warn before closing the tab with unsaved edits.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (stateRef.current !== "saved") e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const change = useCallback((next: ProjectDraft) => {
    // Kept in step at once, so several edits in one event build on each other.
    draftRef.current = next;
    stateRef.current = "dirty";
    setDraft(next);
    setSaveState("dirty");
  }, []);

  /**
   * Merge a patch into the draft; pass a function to derive the patch from the latest draft. Every edit can be
   * undone. `group` names the gesture an edit belongs to; by default edits to the same fields form one.
   * A "drag:<n>" gesture is one step however long it takes.
   */
  const update = useCallback((patch: Partial<ProjectDraft> | ((d: ProjectDraft) => Partial<ProjectDraft>), group?: string) => {
    const d = draftRef.current;
    if (!d) return;
    const after = typeof patch === "function" ? patch(d) : patch;
    const fields = (Object.keys(after) as Array<keyof ProjectDraft>).filter((k) => !equal(d[k], after[k]));
    if (!fields.length) return;
    const before = Object.fromEntries(fields.map((k) => [k, d[k]])) as Partial<ProjectDraft>;
    const kind = group ?? fields.join();
    const last = undoStack.current.at(-1);
    const now = Date.now();
    if (last && last.group === kind && (kind.startsWith("drag:") || now - last.at < GROUP_MS) && !redoStack.current.length) {
      last.before = { ...before, ...last.before };
      last.after = { ...last.after, ...after };
      last.at = now;
    } else {
      undoStack.current = [...undoStack.current.slice(1 - MAX_UNDO), { before, after, group: kind, at: now }];
    }
    redoStack.current = [];
    change({ ...d, ...after });
  }, [change]);

  const updateCaptions = useCallback((patch: NonNullable<ProjectDraft["captions"]>) => {
    update((d) => ({ captions: { ...d.captions, ...patch } }), `captions:${Object.keys(patch).join()}`);
  }, [update]);

  const updateMusic = useCallback((patch: NonNullable<ProjectDraft["music"]>) => {
    update((d) => ({ music: { ...d.music, ...patch } }), `music:${Object.keys(patch).join()}`);
  }, [update]);

  const undo = useCallback(() => {
    const edit = undoStack.current.pop();
    if (!edit || !draftRef.current) return;
    edit.at = 0;
    redoStack.current.push(edit);
    change({ ...draftRef.current, ...edit.before });
  }, [change]);

  const redo = useCallback(() => {
    const edit = redoStack.current.pop();
    if (!edit || !draftRef.current) return;
    undoStack.current.push(edit);
    change({ ...draftRef.current, ...edit.after });
  }, [change]);

  const saveNow = useCallback(async () => {
    if (!draftFor.current || !draftRef.current) return true;
    if (stateRef.current === "saved") return true;
    return persist(draftFor.current, draftRef.current);
  }, [persist]);

  /** The project as it should be rendered: server copy plus current edits. */
  const merged = useCallback((): Project | null => {
    if (!project || !draftRef.current) return null;
    return { ...project, ...draftRef.current };
  }, [project]);

  /** A render request saved the edits server-side; treat the draft as clean. */
  const markSubmitted = useCallback(() => setSaveState("saved"), []);

  return { draft, saveState, update, updateCaptions, updateMusic, saveNow, merged, markSubmitted, busy,
    undo, redo, canUndo: undoStack.current.length > 0 && !busy, canRedo: redoStack.current.length > 0 && !busy };
}

export type DraftApi = ReturnType<typeof useProjectDraft>;
