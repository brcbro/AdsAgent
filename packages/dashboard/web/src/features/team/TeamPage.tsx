import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { AlertTriangle, Bot, CircleCheck, MessageSquareWarning, PencilLine, Plus, Users } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { cn, dateTime, relativeTime } from "@/lib/format";
import { samePerson, useMe } from "@/lib/me";
import { useProjects, useTeam } from "@/lib/queries";
import type { TeamActivity } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/primitives";
import { NameDialog } from "@/components/shell/NameDialog";
import { VIDEO_GRID, VideoCard } from "@/features/studio/VideosPage";

const WHAT: Record<TeamActivity["kind"], { text: string; icon: ReactNode }> = {
  created: { text: "made", icon: <Plus /> },
  edited: { text: "edited", icon: <PencilLine /> },
  approved: { text: "approved", icon: <CircleCheck /> },
  changes_requested: { text: "asked for changes to", icon: <MessageSquareWarning /> },
  brief_approved: { text: "approved", icon: <CircleCheck /> },
  chat: { text: "started the chat", icon: <Bot /> },
};
const ACTIVITY_SHOWN = 40;

/** Everyone's work in one place: who is on the team, what they made, and what happened lately. */
export default function TeamPage() {
  const team = useTeam();
  const projects = useProjects();
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const [naming, setNaming] = useState(false);
  const person = params.get("person") ?? undefined;
  const choose = (name?: string) => setParams(name ? { person: name } : {}, { replace: true });

  // You come first, also before you have made anything.
  const people = useMemo(() => {
    const list = team.data?.people ?? [];
    const mine = list.find((p) => samePerson(p.name, me.name));
    const you = mine ?? (me.name ? { name: me.name, videos: 0, approvals: 0, chats: 0, lastActiveAt: "" } : undefined);
    return you ? [you, ...list.filter((p) => p !== mine)] : list;
  }, [team.data, me.name]);
  const videos = useMemo(() => (projects.data ?? []).filter((p) => !person || samePerson(p.createdBy, person)), [projects.data, person]);
  const activity = (team.data?.activity ?? []).filter((a) => !person || samePerson(a.person, person)).slice(0, ACTIVITY_SHOWN);
  const unnamed = team.data?.unattributed ?? 0;

  if (team.isError && !team.data) {
    return <EmptyState className="h-full" icon={<AlertTriangle />} title="Couldn't load the team" description={errorMessage(team.error)} action={<Button onClick={() => void team.refetch()}>Try again</Button>} />;
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-fg">Team</h1>
            <p className="mt-1 text-sm text-fg-muted">See what everyone is making. Open any video to watch or edit it.</p>
          </div>
          {me.ready && !me.fromLogin && <Button variant="secondary" onClick={() => setNaming(true)}>{me.name ? "Change your name" : "Add your name"}</Button>}
        </div>

        {team.isPending ? <div className="flex flex-wrap gap-3">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-16 w-52 rounded-xl" />)}</div> : (
          <ul className="flex flex-wrap gap-3" aria-label="People">
            <li>
              <PersonButton label="Everyone" icon={<Users className="size-4" />} active={!person} onClick={() => choose()}
                detail={people.length ? `${people.length} ${people.length === 1 ? "person" : "people"}` : "No names yet"} />
            </li>
            {people.map((p) => (
              <li key={p.name.toLowerCase()}>
                <PersonButton label={p.name} you={samePerson(p.name, me.name)} icon={initials(p.name)} active={samePerson(p.name, person)} onClick={() => choose(p.name)}
                  detail={`${p.videos} video${p.videos === 1 ? "" : "s"}${p.lastActiveAt ? ` · ${relativeTime(p.lastActiveAt)}` : ""}`} />
              </li>
            ))}
          </ul>
        )}

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <section aria-labelledby="team-videos" className="min-w-0">
            <h2 id="team-videos" className="mb-3 text-base font-semibold text-fg">{person ? `Videos by ${person}` : "Everyone's videos"}</h2>
            {projects.isPending ? <div className={VIDEO_GRID}>{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="aspect-[4/5] rounded-xl" />)}</div>
              : projects.isError && !projects.data ? <p className="text-sm text-danger">Couldn't load the videos: {errorMessage(projects.error)}</p>
              : videos.length ? <ul className={VIDEO_GRID} aria-label="Videos">{videos.map((p) => <VideoCard key={p.id} project={p} />)}</ul>
              : <Empty>{person ? `No videos by ${person} yet.` : "No videos yet."}</Empty>}
            {!person && unnamed > 0 && <p className="mt-4 text-xs text-fg-muted">{unnamed === 1 ? "1 video was" : `${unnamed} videos were`} made without a name, so it isn't known who made {unnamed === 1 ? "it" : "them"}.</p>}
          </section>
          <section aria-labelledby="team-activity" className="min-w-0">
            <h2 id="team-activity" className="mb-3 text-base font-semibold text-fg">Recent activity</h2>
            {team.isPending ? <Skeleton className="h-40 rounded-xl" />
              : activity.length ? <ol className="divide-y divide-line rounded-xl border border-line bg-surface">{activity.map((a) => <ActivityRow key={a.id} item={a} />)}</ol>
              : <Empty>What people make, edit and approve from now on shows up here.</Empty>}
          </section>
        </div>
      </div>
      <NameDialog open={naming} onOpenChange={setNaming} />
    </div>
  );
}

/** First and last name's first letters. */
function initials(name: string): string {
  const words = name.split(" ").filter(Boolean);
  return [words[0], ...(words.length > 1 ? [words[words.length - 1]] : [])].map((w) => [...(w ?? "")][0]?.toUpperCase() ?? "").join("");
}

const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-sm text-fg-muted">{children}</p>;

function PersonButton({ label, you, icon, detail, active, onClick }: { label: string; you?: boolean; icon: ReactNode; detail: string; active: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={cn("press flex max-w-72 items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors", active ? "border-accent bg-accent-subtle" : "border-line bg-surface hover:border-line-strong")}>
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-accent-fg" aria-hidden>{icon}</span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-fg">{label}{you && <span className="font-normal text-fg-muted"> (you)</span>}</span>
        <span className="block truncate text-xs text-fg-muted">{detail}</span>
      </span>
    </button>
  );
}

function ActivityRow({ item }: { item: TeamActivity }) {
  const to = item.projectId ? `/studio/${item.projectId}` : item.sessionId ? `/agent/${item.sessionId}` : "/autopilot";
  return (
    <li className="flex gap-3 px-3.5 py-3 text-sm">
      <span className="mt-0.5 shrink-0 text-fg-muted [&_svg]:size-4" aria-hidden>{WHAT[item.kind].icon}</span>
      <div className="min-w-0">
        <p className="break-words text-fg-secondary"><span className="font-medium text-fg">{item.person}</span> {WHAT[item.kind].text} <Link to={to} className="font-medium text-accent hover:underline">{item.title}</Link></p>
        {item.comment && <p className="mt-0.5 line-clamp-2 text-xs break-words text-fg-secondary">"{item.comment}"</p>}
        <time dateTime={item.at} title={dateTime(item.at)} className="mt-0.5 block text-xs text-fg-muted">{relativeTime(item.at)}</time>
      </div>
    </li>
  );
}
