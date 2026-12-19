import type express from "express";
import { PerformanceStore } from "@ai-ads/performance";
import {
  AdBriefContent, AutopilotSetup, BriefStore, approveBrief, briefEvidence, briefVideos, checkBrief, loadMetadata, measureAll, saveMetadata,
  writeBrief, type AdBrief,
} from "@ai-ads/pipeline";
import { AgentStore } from "../../../pipeline/src/agent-store.js";
import { avatarAllowed, cachedAvatars } from "../../../pipeline/src/avatar-catalog.js";
import { llmConfigured } from "../teardown-deps.js";
import { loginName } from "../team.js";
import type { registerPerformanceRoutes } from "./performance.js";

const MEASURE_EVERY_MS = 60_000;

/** The loop from brief to results and back (pipeline/src/ad-briefs.ts). */
export function registerAutopilotRoutes(app: express.Express, performance: ReturnType<typeof registerPerformanceRoutes>, opts: { startWorker: () => void }): { close: () => void } {
  const briefs = new BriefStore();
  const agent = new AgentStore();
  const perf = new PerformanceStore();

  const setup = (): AutopilotSetup | null => {
    try { return AutopilotSetup.parse(JSON.parse(perf.setting("autopilotSetup", "null"))); } catch { return null; }
  };
  const autoOn = () => perf.setting("autopilotAuto", "1") === "1";

  let writing: { since: string; what: "new" | "rewrite" } | null = null;
  let writeError: string | null = null;

  let measuredAt = 0;
  const measure = () => { measuredAt = Date.now(); return measureAll(briefs, perf); };

  /** Starts the writer and answers at once: a model call can take longer than a proxy keeps a request open. */
  function startWriting(options: { note?: string; previous?: AdBrief; auto?: boolean }): void {
    const current = setup();
    if (!current) throw Object.assign(new Error("Describe your offer first"), { status: 409 });
    if (!llmConfigured()) throw Object.assign(new Error("No AI key is configured on this server (ANTHROPIC_API_KEY or OPENROUTER_API_KEY)"), { status: 409 });
    if (writing) throw Object.assign(new Error("A brief is already being written"), { status: 409 });
    const ready = measure();
    writing = { since: new Date().toISOString(), what: options.previous ? "rewrite" : "new" };
    writeError = null;
    void (async () => {
      try {
        const written = await writeBrief({ setup: current, perf, briefs: briefs.list(), note: options.note, previous: options.previous });
        if (options.previous) {
          const now = briefs.get(options.previous.id);
          if (now.status !== "review") return; // Decided while it was being rewritten: that decision stands.
          briefs.save({ ...now, ...written, notes: [...(now.notes ?? []), ...(options.note ? [options.note] : [])] });
          return;
        }
        briefs.add({ ...written, presenter: current.presenter, auto: options.auto || undefined });
        // Their results were in front of the writer; they don't start another brief.
        for (const b of ready) briefs.save({ ...briefs.get(b.id), followedUp: true });
      } catch (err) {
        writeError = err instanceof Error ? err.message : String(err);
        console.error(`[autopilot] brief failed: ${writeError}`);
      } finally { writing = null; }
    })();
  }

  // New numbers from Meta: give verdicts, and write the next brief when a round has one and nothing waits for a decision.
  performance.onSynced(() => {
    const ready = measure();
    if (!ready.length || !autoOn() || briefs.pending() || writing || !setup() || !llmConfigured()) return;
    startWriting({ auto: true });
  });

  app.get("/api/autopilot", (_req, res) => {
    if (Date.now() - measuredAt > MEASURE_EVERY_MS) measure();
    const list = briefs.list();
    const jobs = agent.jobsForProjects(list.flatMap((b) => b.projectIds));
    const ads = new Map<string, Array<{ id: string; name: string }>>();
    const names = new Map<string, string>();
    for (const a of perf.ads()) {
      names.set(a.id, a.name);
      if (a.projectId) ads.set(a.projectId, [...(ads.get(a.projectId) ?? []), { id: a.id, name: a.name }]);
    }
    res.json({
      setup: setup(), auto: autoOn(), llmConfigured: llmConfigured(), writing, writeError,
      knows: { ...briefEvidence(perf, list).learnedFrom, accounts: perf.accounts().length },
      briefs: list.map((b) => ({
        ...b, checks: checkBrief(b), sources: b.sourceAdIds.map((id) => names.get(id) ?? id),
        videos: briefVideos(b, { project: loadMetadata, jobs, ads }),
      })),
    });
  });

  app.put("/api/autopilot/setup", (req, res) => {
    const next = AutopilotSetup.safeParse(req.body);
    if (!next.success) { res.status(400).json({ error: next.error.issues[0]?.path[0] === "offer" ? "Describe the offer in at least 20 characters" : "Check the settings", details: next.error.issues }); return; }
    perf.setSetting("autopilotSetup", JSON.stringify(next.data));
    res.json({ ok: true });
  });

  app.put("/api/autopilot/auto", (req, res) => {
    perf.setSetting("autopilotAuto", req.body?.on === true ? "1" : "0");
    res.json({ ok: true });
  });

  app.post("/api/autopilot/briefs", (req, res) => {
    if (briefs.pending()) { res.status(409).json({ error: "Decide on the brief that is waiting first" }); return; }
    startWriting({ note: typeof req.body?.note === "string" ? req.body.note.slice(0, 1000) : undefined });
    res.status(202).json({ ok: true });
  });

  const waiting = (id: string) => {
    const brief = briefs.get(id);
    if (brief.status !== "review") throw Object.assign(new Error("This brief was already decided"), { status: 409 });
    return brief;
  };

  app.post("/api/autopilot/briefs/:id/rewrite", (req, res) => {
    const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 1000) : "";
    if (!note) { res.status(400).json({ error: "Say what should change" }); return; }
    const brief = waiting(req.params.id);
    // Built on what is on screen, so hand edits are not lost.
    const edited = AdBriefContent.safeParse(req.body?.content);
    startWriting({ note, previous: edited.success ? briefs.save({ ...brief, ...edited.data }) : brief });
    res.status(202).json({ ok: true });
  });

  /** Saves hand edits; the answer carries the claim check for the new text. */
  app.put("/api/autopilot/briefs/:id", (req, res) => {
    if (writing?.what === "rewrite") { res.status(409).json({ error: "This brief is being rewritten" }); return; }
    const content = AdBriefContent.safeParse(req.body);
    if (!content.success) { res.status(400).json({ error: "Every hook, the main text and the call to action need words", details: content.error.issues }); return; }
    const saved = briefs.save({ ...waiting(req.params.id), ...content.data });
    res.json({ checks: checkBrief(saved) });
  });

  app.post("/api/autopilot/briefs/:id/approve", (req, res) => {
    if (writing?.what === "rewrite") { res.status(409).json({ error: "This brief is being rewritten" }); return; }
    const body = { content: req.body?.content as unknown, by: loginName(req) ?? String(req.body?.by ?? ""), presenterId: String(req.body?.presenterId ?? "") };
    const avatar = cachedAvatars().find((a) => a.avatar_id === body.presenterId);
    if (!avatar) { res.status(400).json({ error: "Choose a presenter first" }); return; }
    if (!avatarAllowed(avatar.avatar_id, avatar.ownership)) { res.status(400).json({ error: "This presenter is not on the approved shortlist" }); return; }
    const presenter = { id: avatar.avatar_id, name: avatar.avatar_name, image: avatar.preview_image_url, gender: avatar.gender, ownership: avatar.ownership };
    const brief = approveBrief({ briefs, agent, saveProject: saveMetadata }, req.params.id, { content: body.content, by: body.by, presenter });
    // The next brief starts with the same choice.
    const current = setup();
    if (current) perf.setSetting("autopilotSetup", JSON.stringify({ ...current, presenter }));
    opts.startWorker();
    res.json({ ok: true, projectIds: brief.projectIds });
  });

  app.post("/api/autopilot/briefs/:id/skip", (req, res) => {
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
    briefs.save({ ...waiting(req.params.id), status: "skipped", skippedReason: reason || undefined });
    res.json({ ok: true });
  });

  return { close: () => { briefs.close(); agent.close(); perf.close(); } };
}
