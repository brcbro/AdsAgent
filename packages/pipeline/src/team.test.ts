import assert from "node:assert/strict";
import test from "node:test";
import { ProjectMetadata } from "@ai-ads/core";
import { mergeClientMetadata } from "../../dashboard/src/routes/projects.js";
import { personOf } from "../../dashboard/src/team.js";
import { AgentStore, type AgentJob, type AgentSessionSummary } from "./agent-store.js";
import { buildTeam, cleanName, nameFromLogin } from "./team.js";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 19, 10, minute)).toISOString();
const project = (id: string, over: Record<string, unknown> = {}) => ProjectMetadata.parse({
  id, title: `Video ${id}`, scriptDe: "Hook. Rest.", avatar: { heygenAvatarId: "a" }, createdAt: at(0), updatedAt: at(0), ...over,
});
const request = (headers: Record<string, string>) => ({ get: (name: string) => headers[name.toLowerCase()] }) as unknown as Parameters<typeof personOf>[0];

test("the team is read from the names on the work, and capitals do not split a person", () => {
  const chat = { title: "Chat", createdAt: at(1), updatedAt: at(1), createdBy: "Mia" };
  const team = buildTeam({
    projects: [
      project("a", { createdBy: "anna", lastEdit: { by: "Jonas", at: at(5) } }),
      project("b", { createdBy: "Anna", createdAt: at(10), lastEdit: { by: "Anna", at: at(10) }, approval: { state: "changes_requested", by: "Jonas", comment: "Too long", at: at(20), renderAt: at(12) } }),
      project("old"),
      project("queue"),
    ],
    chats: [{ ...chat, id: "c1", messageCount: 2 }, { ...chat, id: "c2", messageCount: 0 }] as AgentSessionSummary[],
    jobs: [{ projectId: "queue", approvedBy: "Mia", approvedAt: at(30) }, { projectId: "b", approvedBy: "Mia", approvedAt: at(31) }] as AgentJob[],
    briefs: [],
  });
  assert.deepEqual(team.people.map((p) => [p.name, p.videos, p.approvals, p.chats]), [["Mia", 0, 1, 1], ["Jonas", 0, 0, 0], ["Anna", 2, 0, 0]]);
  assert.equal(team.unattributed, 2);
  // Saving a moment after making the video is not a second event; a decision on the project wins over the queue's.
  assert.deepEqual(team.activity.map((a) => a.id), ["approved:queue", "changes_requested:b", "created:b", "edited:a", "chat:c1", "created:a"]);
});

test("a person is the login when there is one, else the name from the browser", () => {
  assert.equal(nameFromLogin("anna.schmidt+ads@firma.de"), "Anna Schmidt");
  assert.equal(nameFromLogin("jonas"), "jonas");
  assert.equal(cleanName("  Mia \n Weber "), "Mia Weber");
  assert.equal(cleanName("   "), undefined);
  assert.equal(personOf(request({ "x-team-user": encodeURIComponent("Jürgen Groß") })), "Jürgen Groß");
  assert.equal(personOf(request({ "x-team-user": "Jonas", "cf-access-authenticated-user-email": "mia@firma.de" })), "Mia");
  assert.equal(personOf(request({ "x-team-user": "%E0%A4%A" })), undefined, "a broken header is no name, not an error");
  assert.equal(personOf(request({})), undefined);
});

test("the editor cannot change who made or last edited a video", () => {
  const merged = mergeClientMetadata(project("a", { createdBy: "Anna", lastEdit: { by: "Anna", at: at(1) } }), { createdBy: "Eve", lastEdit: null }, "a");
  assert.equal(merged.createdBy, "Anna");
  assert.deepEqual(merged.lastEdit, { by: "Anna", at: at(1) });
  assert.equal(mergeClientMetadata(project("b"), { createdBy: "Eve" }, "b").createdBy, undefined);
});

test("New chat reuses your own empty chat, never a colleague's, and the job carries who asked", () => {
  const store = new AgentStore(":memory:");
  try {
    const anna = store.newSession("Anna");
    assert.notEqual(store.newSession("Jonas").id, anna.id);
    assert.equal(store.newSession("Anna").id, anna.id);
    assert.notEqual(store.newSession().id, anna.id);
    const job = store.enqueue(anna.id, "Ein Video", 20, true, { createdBy: "Jonas" });
    assert.equal(store.job(job.id)?.createdBy, "Jonas");
    assert.equal(store.sessionSummaries().find((s) => s.id === anna.id)?.createdBy, "Anna");
  } finally { store.close(); }
});
