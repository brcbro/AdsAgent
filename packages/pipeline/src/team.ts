import type { ProjectMetadata } from "@ai-ads/core";
import type { AdBrief } from "./ad-briefs.js";
import type { AgentJob, AgentSessionSummary } from "./agent-store.js";

/*
 * The Team page: who made what, and what happened lately. Nothing is stored for it. It is read from the names kept on
 * the work itself (ProjectMetadata.createdBy / lastEdit / approval, chats, briefs), so it can't drift from the work.
 */

export type TeamActivityKind = "created" | "edited" | "approved" | "changes_requested" | "brief_approved" | "chat";
export interface TeamActivity {
  id: string; kind: TeamActivityKind; person: string; at: string; title: string;
  /** The video, when there is one to open. */
  projectId?: string;
  sessionId?: string;
  comment?: string;
}
export interface TeamPerson { name: string; videos: number; approvals: number; chats: number; lastActiveAt: string }
export interface Team { people: TeamPerson[]; activity: TeamActivity[]; /** Videos from before names were recorded. */ unattributed: number }

/** One spelling per person: no stray spaces, at most 80 characters. Undefined when nothing is left. */
export function cleanName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().replace(/\s+/g, " ").slice(0, 80).trim() || undefined;
}

/** The person behind a sign-in name: "anna.schmidt@firma.de" is Anna Schmidt. Anything that is no address stays as it is. */
export function nameFromLogin(value: unknown): string | undefined {
  const login = cleanName(value);
  const at = login?.indexOf("@") ?? -1;
  if (!login || at < 1) return login;
  return cleanName(login.slice(0, at).replace(/\+.*$/, "").split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ")) ?? login;
}

/** Names that differ only in capitals are the same person. */
export const personKey = (name: string) => name.trim().toLowerCase();

const MAX_ACTIVITY = 200;
/** An edit within this time of making the video is part of making it. */
const SAME_MOMENT_MS = 60_000;

export function buildTeam(work: { projects: ProjectMetadata[]; chats: AgentSessionSummary[]; jobs: AgentJob[]; briefs: AdBrief[] }): Team {
  const activity: TeamActivity[] = [];
  const add = (kind: TeamActivityKind, person: string | undefined, at: string | undefined, rest: Omit<TeamActivity, "id" | "kind" | "person" | "at"> & { ref: string }) => {
    if (!person || !at) return;
    const { ref, ...item } = rest;
    activity.push({ id: `${kind}:${ref}`, kind, person, at, ...item });
  };

  for (const p of work.projects) {
    const item = { ref: p.id, title: p.title || p.id, projectId: p.id };
    add("created", p.createdBy, p.createdAt, item);
    const partOfCreating = p.lastEdit && p.createdBy && personKey(p.createdBy) === personKey(p.lastEdit.by) && Date.parse(p.lastEdit.at) - Date.parse(p.createdAt) < SAME_MOMENT_MS;
    if (!partOfCreating) add("edited", p.lastEdit?.by, p.lastEdit?.at, item);
    if (p.approval) add(p.approval.state, p.approval.by, p.approval.at, { ...item, comment: p.approval.comment });
  }
  // Videos approved in the agent's queue carry the approval on the job; the same approval is not counted twice.
  const projects = new Map(work.projects.map((p) => [p.id, p]));
  for (const j of work.jobs) {
    const project = projects.get(j.projectId);
    if (project && !project.approval) add("approved", j.approvedBy, j.approvedAt, { ref: j.projectId, title: project.title || j.title || "Video", projectId: j.projectId });
  }
  for (const b of work.briefs) add("brief_approved", b.approvedBy, b.approvedAt, { ref: b.id, title: `Brief ${b.number}: ${b.title}` });
  for (const c of work.chats) if (c.messageCount) add("chat", c.createdBy, c.createdAt, { ref: c.id, title: c.title, sessionId: c.id });
  activity.sort((a, b) => b.at.localeCompare(a.at));

  // Newest first, so each person is listed under the spelling used last.
  const people = new Map<string, TeamPerson>();
  for (const a of activity) {
    const key = personKey(a.person);
    const person = people.get(key) ?? { name: a.person, videos: 0, approvals: 0, chats: 0, lastActiveAt: a.at };
    if (a.kind === "created") person.videos++;
    if (a.kind === "approved" || a.kind === "brief_approved") person.approvals++;
    if (a.kind === "chat") person.chats++;
    people.set(key, person);
  }
  return { people: [...people.values()], activity: activity.slice(0, MAX_ACTIVITY), unattributed: work.projects.filter((p) => !p.createdBy).length };
}
