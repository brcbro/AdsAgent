import { useEffect, useSyncExternalStore } from "react";
import { isBusy } from "@/lib/format";
import type { Project } from "@/lib/types";

// Survives remounts so returning to a project doesn't reload its video.
const versions = new Map<string, string>();
const listeners = new Set<() => void>();
// Last status seen per project, shared by every caller so a finished render bumps the version once.
const lastStatus = new Map<string, Project["status"]>();

/** Point the player at a new file for this project (after a render finishes or a version is restored). */
export function bumpVideoVersion(projectId: string) {
  versions.set(projectId, String(Date.now()));
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/*
 * Cache key for a project's MP4 (and its source clip). It changes only when the video itself
 * changes, so autosaves, avatar changes and format switches never restart playback. Safe to call
 * from many components (the Studio, every sidebar thumbnail) for the same project.
 */
export function useVideoVersion(project: Project | undefined): string | undefined {
  if (project && !versions.has(project.id)) versions.set(project.id, project.updatedAt);
  const version = useSyncExternalStore(subscribe, () => (project ? versions.get(project.id) : undefined));

  useEffect(() => {
    if (!project) return;
    const prev = lastStatus.get(project.id);
    lastStatus.set(project.id, project.status);
    // Any end of a render (done, error, or stopped back to draft) may have replaced the video or the
    // saved avatar clip. Metadata autosaves never cause this transition, so typing never reloads playback.
    if (prev && isBusy(prev) && !isBusy(project.status)) bumpVideoVersion(project.id);
  }, [project?.id, project?.status]);

  return version;
}
