import { useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Archive, Bot, Copy, Download, Film, Hash, MoreHorizontal, Pencil, Plus, TrendingDown, Trophy, UserRound } from "lucide-react";
import { api, errorMessage, exportUrl, videoUrl } from "@/lib/api";
import { cn, isBusy, PROJECT_STATUS, relativeTime } from "@/lib/format";
import { samePerson, useMe } from "@/lib/me";
import { copyText, useInView } from "@/lib/hooks";
import { keys, useProjectPerformance, useProjects } from "@/lib/queries";
import type { Project, ProjectPerformance } from "@/lib/types";
import { Button, IconButton } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/dialog";
import { Menu, RightClickMenu, type MenuEntry } from "@/components/ui/menu";
import { Badge, Chip, EmptyState, SearchInput, Select, Skeleton } from "@/components/ui/primitives";
import { useShell } from "@/components/shell/shell-context";
import { useVideoVersion } from "./useVideoVersion";

type Filter = "all" | "finished" | "draft" | "active" | "failed" | "imported";
type Sort = "recent" | "name";

const FILTERS: Record<Filter, { label: string; match: (p: Project) => boolean }> = {
  all: { label: "All", match: () => true },
  finished: { label: "Finished", match: (p) => p.status === "done" },
  draft: { label: "Drafts", match: (p) => p.status === "draft" },
  active: { label: "In progress", match: (p) => isBusy(p.status) },
  failed: { label: "Failed", match: (p) => p.status === "error" },
  imported: { label: "Imported ads", match: (p) => !!p.imported },
};

export const VIDEO_GRID = "grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4 sm:grid-cols-[repeat(auto-fill,minmax(190px,1fr))]";

/** Home: every video as a card. Click one to edit it. */
export function VideosPage() {
  const projects = useProjects();
  const shell = useShell();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("recent");
  const me = useMe();
  const [maker, setMaker] = useState("");
  const all = projects.data ?? [];
  // One entry per person, in the spelling used last, with you first.
  const makers = useMemo(() => {
    const names = new Map<string, string>();
    for (const p of projects.data ?? []) if (p.createdBy && !names.has(p.createdBy.toLowerCase())) names.set(p.createdBy.toLowerCase(), p.createdBy);
    return [...names.values()].sort((a, b) => Number(samePerson(b, me.name)) - Number(samePerson(a, me.name)) || a.localeCompare(b));
  }, [projects.data, me.name]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (projects.data ?? [])
      .filter((p) => FILTERS[filter].match(p))
      .filter((p) => !maker || samePerson(p.createdBy, maker))
      .filter((p) => !q || `${p.title} ${p.id} ${p.avatar?.name ?? ""} ${p.createdBy ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => (sort === "name" ? (a.title || a.id).localeCompare(b.title || b.id) : (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "")));
  }, [projects.data, query, filter, sort, maker]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-fg">Videos</h1>
            <p className="mt-1 text-sm text-fg-muted">Click a video to edit it, or start a new one.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" asChild><Link to="/agent"><Bot /> Let the AI Agent make one</Link></Button>
            <Button variant="primary" onClick={() => shell.setNewProjectOpen(true)}><Plus /> New video</Button>
          </div>
        </div>
        {projects.isPending ? (
          <div className={VIDEO_GRID}>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-[4/5] rounded-xl" />)}</div>
        ) : !all.length ? (
          <EmptyState icon={<Film />} title="Create your first video" description="Write a script and choose a presenter, bring in a finished ad, or let the AI Agent make one for you." />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput value={query} onChange={setQuery} placeholder="Search videos" className="w-full sm:w-64" />
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
                {(Object.keys(FILTERS) as Filter[]).map((f) => {
                  const n = all.filter(FILTERS[f].match).length;
                  return n || f === "all" ? <Chip key={f} active={filter === f} onClick={() => setFilter(f)} count={n}>{FILTERS[f].label}</Chip> : null;
                })}
              </div>
              {makers.length > 0 && (
                <div className="ml-auto w-44">
                  <Select aria-label="Made by" value={maker} onChange={(e) => setMaker(e.target.value)}>
                    <option value="">Made by anyone</option>
                    {makers.map((m) => <option key={m} value={m}>{samePerson(m, me.name) ? `${m} (you)` : m}</option>)}
                  </Select>
                </div>
              )}
              <div className={cn("w-36", !makers.length && "ml-auto")}>
                <Select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  <option value="recent">Last edited</option>
                  <option value="name">Name (A–Z)</option>
                </Select>
              </div>
            </div>
            {shown.length
              ? <ul className={VIDEO_GRID} aria-label="Videos">{shown.map((p) => <VideoCard key={p.id} project={p} />)}</ul>
              : <p className="py-16 text-center text-sm text-fg-muted">No videos match. Try another search or filter.</p>}
          </>
        )}
      </div>
    </div>
  );
}

export function VideoCard({ project }: { project: Project }) {
  const perf = useProjectPerformance().data?.[project.id];
  const client = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [renaming, setRenaming] = useState(false);
  const status = project.status === "done"
    ? project.approved ? { label: "Approved", tone: "success" as const } : { label: "Finished", tone: "neutral" as const }
    : PROJECT_STATUS[project.status] ?? PROJECT_STATUS.draft;
  const busy = isBusy(project.status);

  async function rename(title: string) {
    setRenaming(false);
    const clean = title.trim();
    if (!clean || clean === project.title) return;
    try {
      const saved = await api.saveProject(project.id, { title: clean });
      client.setQueryData(keys.project(project.id), saved);
      client.setQueryData<Project[]>(keys.projects, (list) => list?.map((p) => (p.id === project.id ? saved : p)));
      toast.success("Video renamed");
    } catch (err) {
      toast.error("Couldn't rename the video", { description: errorMessage(err) });
    }
  }

  async function duplicate() {
    try {
      const copy = await api.createProject({
        id: `video_${Date.now()}`,
        title: `${project.title || project.id} (copy)`,
        scriptDe: project.scriptDe,
        introMs: project.introMs,
        aspectRatio: project.aspectRatio,
        avatar: project.avatar,
        music: project.music,
        captions: project.captions,
      });
      const saved = await api.saveProject(copy.id, {
        outputSpeed: project.outputSpeed, fullAvatar: project.fullAvatar, brollCutMs: project.brollCutMs,
        videoFormat: project.videoFormat, creativeStrategy: project.creativeStrategy, hookDe: project.hookDe,
        hookVariants: project.variantOf ? undefined : project.hookVariants,
      });
      client.setQueryData<Project[]>(keys.projects, (list) => [saved, ...(list ?? [])]);
      toast.success("Video duplicated");
      navigate(`/studio/${saved.id}`);
    } catch (err) {
      toast.error("Couldn't duplicate the video", { description: errorMessage(err) });
    }
  }

  async function archive() {
    const ok = await confirm({
      title: `Archive "${project.title || project.id}"?`,
      description: "It disappears from this list but is not deleted: it moves to data/archive and can be moved back.",
      confirmLabel: "Archive video",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await api.archiveProject(project.id);
      const remaining = (client.getQueryData<Project[]>(keys.projects) ?? []).filter((p) => p.id !== project.id);
      client.setQueryData(keys.projects, remaining);
      client.removeQueries({ queryKey: keys.project(project.id) });
      toast.success("Video archived");
    } catch (err) {
      toast.error("Couldn't archive the video", { description: errorMessage(err) });
    }
  }

  const items: MenuEntry[] = [
    { label: "Rename", icon: <Pencil />, onSelect: () => setRenaming(true), disabled: busy, keepFocus: true },
    // A copy carries settings only; an imported ad's footage would be missing. New versions come from "Try a new hook".
    { label: "Duplicate", icon: <Copy />, onSelect: duplicate, disabled: !!project.imported, description: project.imported ? "For an imported ad, open it and use Try a new hook" : undefined },
    { label: "Copy project ID", icon: <Hash />, onSelect: async () => { if (await copyText(project.id)) toast.success("Project ID copied"); } },
    ...(project.status === "done" && project.approved ? [{
      label: "Download MP4", icon: <Download />, onSelect: () => {
        const a = document.createElement("a");
        a.href = exportUrl(project.id);
        a.download = `${project.exportName || project.title || project.id}.mp4`;
        a.click();
      },
    }] : []),
    { label: "Archive", icon: <Archive />, onSelect: archive, danger: true, disabled: busy, separatorBefore: true },
  ];

  return (
    <RightClickMenu items={items}>
      <li className="group relative overflow-hidden rounded-xl border border-line bg-surface transition-shadow hover:shadow-md [content-visibility:auto] [contain-intrinsic-size:auto_300px]">
        <ProjectThumb project={project} large />
        <Badge tone={status.tone} dot={busy} pulse={busy} className="absolute top-2 left-2 shadow-sm">{status.label}</Badge>
        <div className="space-y-1 p-3">
          {renaming ? (
            <RenameInput initial={project.title} onDone={rename} />
          ) : (
            <Link
              to={`/studio/${project.id}`}
              className="line-clamp-3 min-h-10 text-sm leading-5 font-medium break-words text-fg after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-accent"
              title={project.title || project.id}
            >
              {project.title || project.id}
            </Link>
          )}
          <div className="flex items-center gap-1.5 text-xs text-fg-muted">
            <span className="truncate">{relativeTime(project.updatedAt)}</span><span aria-hidden>·</span><span>{project.aspectRatio ?? "16:9"}</span>
            {project.variantLabel && <><span aria-hidden>·</span><span>{project.variantLabel}</span></>}
          </div>
          {project.createdBy && <div className="truncate text-xs text-fg-muted" data-testid="made-by">by {project.createdBy}</div>}
          {perf && <PerformanceStrip perf={perf} />}
        </div>
        <div className="absolute top-1.5 right-1.5 z-10">
          <Menu trigger={<IconButton label="Video actions" size="icon-sm" variant="secondary" tooltip={false}><MoreHorizontal /></IconButton>} items={items} />
        </div>
      </li>
    </RightClickMenu>
  );
}

/** Live ad results for projects linked on the Performance page: 30-day spend, best hook rate, flags. */
function PerformanceStrip({ perf }: { perf: ProjectPerformance }) {
  const hook = perf.bestHookRate === undefined ? null : `${Math.round(perf.bestHookRate * 100)}% hook`;
  const title = `${perf.ads} linked ad${perf.ads === 1 ? "" : "s"} · ${perf.impressions.toLocaleString()} impressions in 30 days${perf.bestVariantKey ? ` · best variant ${perf.bestVariantKey}` : ""}`;
  return (
    <div className="tabular mt-1 flex items-center gap-1.5 text-[11px] text-fg-muted" data-testid="project-performance" title={title}>
      <span>€{Math.round(perf.spend).toLocaleString()}</span>
      {hook && <><span aria-hidden>·</span><span>{hook}</span></>}
      {perf.winners > 0 && <Trophy className="size-3 text-success" aria-label={`${perf.winners} winning ad${perf.winners === 1 ? "" : "s"}`} />}
      {perf.fatigued > 0 && <TrendingDown className="size-3 text-warning" aria-label="Fatigued ad" />}
    </div>
  );
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (value: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (value: string) => { if (!done.current) { done.current = true; onDone(value); } };
  return (
    <input
      ref={ref}
      autoFocus
      defaultValue={initial}
      aria-label="Video name"
      onFocus={(e) => e.target.select()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) finish(e.currentTarget.value);
        if (e.key === "Escape") finish(initial);
      }}
      className="relative z-10 h-7 w-full rounded-md border border-accent bg-surface px-2 text-sm text-fg ring-3 ring-accent/15 outline-none"
    />
  );
}

function ProjectThumb({ project, large }: { project: Project; large?: boolean }) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const [failed, setFailed] = useState(false);
  const version = useVideoVersion(project);
  const image = project.avatar?.previewImageUrl;
  return (
    <div ref={ref} className={cn("relative grid place-items-center overflow-hidden", large ? "aspect-[4/5] w-full bg-stage text-white/40 [&_svg]:size-7" : "size-11 shrink-0 rounded-md border border-line bg-subtle text-fg-muted")}>
      {project.status === "done" && inView && !failed ? (
        <video
          src={`${videoUrl(project.id, version)}#t=1`}
          preload="metadata"
          muted
          playsInline
          onError={() => setFailed(true)}
          className="size-full object-cover"
          aria-hidden
        />
      ) : image && !failed ? (
        <img src={image} alt="" loading="lazy" onError={() => setFailed(true)} className="size-full object-cover" />
      ) : project.avatar?.heygenAvatarId ? <UserRound className="size-4" /> : <Film className="size-4" />}
    </div>
  );
}
