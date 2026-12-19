import type { Page } from "@playwright/test";
import { performanceReport } from "./mock-performance";

/*
 * In-browser fake of the dashboard API. Every /api request is answered here; anything without a
 * handler is recorded in `unexpected` and fails with 501, so a test can assert that the UI made
 * no request it didn't mean to (for example a render that would spend API credits).
 */

const now = Date.now();
const iso = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();

export function fixtures() {
  const projects = [
    {
      id: "proj_ready", title: "Trading FOMO — Hook A", scriptDe: "Trading ohne System ist riskant. Lerne klare Regeln. Melde dich heute an.",
      introMs: 6000, avatarZoom: 1, aspectRatio: "9:16", outputSpeed: 1, fullAvatar: false, avatar: { heygenAvatarId: "", name: "Local waveform preview" },
      music: { enabled: true, volume: 0.25, file: "data/music/a.mp3" }, captions: { presetId: "meta-clean", fontSize: 32, bottomPercent: 18 },
      status: "done", createdAt: iso(120), updatedAt: iso(5), outputFile: "E:/video/proj_ready.mp4", hasSourceClip: true,
    },
    {
      id: "proj_draft", title: "Draft — Risk rules", scriptDe: "Drei Regeln für dein Risikomanagement.",
      introMs: 6000, avatarZoom: 1, aspectRatio: "9:16", avatar: { heygenAvatarId: "" },
      captions: { presetId: "meta-clean", fontSize: 32 }, status: "draft", createdAt: iso(300), updatedAt: iso(60), hasSourceClip: false,
    },
  ];
  const versions: Record<string, unknown[]> = {
    proj_ready: [
      { id: `v_${now - 60_000}`, createdAt: iso(1), file: "a.mp4", sizeBytes: 4_000_000,
        settings: { aspectRatio: "9:16", captions: { presetId: "meta-bold", fontSize: 40 }, music: { enabled: true, volume: 0.1 }, outputSpeed: 1.1, scriptDe: "Neu." } },
      { id: `v_${now - 3_600_000}`, createdAt: iso(60), file: "b.mp4", sizeBytes: 4_100_000,
        settings: { aspectRatio: "9:16", captions: { presetId: "meta-clean", fontSize: 32 }, music: { enabled: true, volume: 0.25 }, outputSpeed: 1, scriptDe: "Alt." } },
    ],
  };
  const agent = {
    workerRunning: true,
    sessions: [{
      id: "chat_2", title: "NVDA FOMO hook", createdAt: iso(30), messages: [{ role: "user", text: "Verpasster NVDA-Run", at: iso(30) }],
    }, {
      id: "chat_1", title: "Workday planning video", createdAt: iso(90),
      messages: [
        { role: "user", text: "Create a ten-second video about planning.", at: iso(90) },
        { role: "assistant", text: "Here is your **German** video.", at: iso(88) },
      ],
    }, {
      id: "chat_3", title: "New agent chat", createdAt: iso(5), messages: [],
    }, {
      id: "chat_4", title: "Rendering test", createdAt: iso(8), messages: [{ role: "user", text: "Ein Video über Disziplin", at: iso(8) }],
    }],
    jobs: [
      { id: "job_video", sessionId: "chat_1", projectId: "proj_ready", brief: "Planning video", title: "Planning video", targetSeconds: 10, autoProduce: true,
        status: "done", stage: "complete", createdAt: iso(90), updatedAt: iso(85), attempts: 1, events: [{ at: iso(90), text: "Worker started" }],
        scriptDe: "Plane deinen Tag in drei klaren Schritten.",
        quality: { passed: true, checkedAt: iso(85), durationSeconds: 9.8, checks: [{ name: "Decodes", result: "pass", detail: "ok" }] } },
      { id: "job_running", sessionId: "chat_4", projectId: "agent_running", brief: "Ein Video über Disziplin", title: "Disziplin", targetSeconds: 20, autoProduce: true,
        status: "running", stage: "avatar", productionMode: "heygen", avatarName: "Anna Office", createdAt: iso(4), updatedAt: iso(1), attempts: 1,
        events: [{ at: iso(4), text: "Worker started" }, { at: iso(1), text: "HeyGen: processing" }] },
      { id: "job_reply", sessionId: "chat_1", projectId: "agent_reply", brief: "Can I edit the script?", title: "Question about scripts", targetSeconds: 20, autoProduce: true,
        status: "done", stage: "complete", createdAt: iso(70), updatedAt: iso(69), attempts: 1, events: [{ at: iso(70), text: "Answered" }] },
      { id: "job_review", sessionId: "chat_2", projectId: "agent_review", brief: "Verpasster NVDA-Run", title: "NVDA FOMO", targetSeconds: 20, autoProduce: false,
        status: "script_review", stage: "voice", createdAt: iso(30), updatedAt: iso(29), attempts: 1, events: [{ at: iso(30), text: "Script ready for review" }],
        scriptDe: "Hast du den NVDA-Run verpasst? Dann kennst du das Gefühl. Hol dir jetzt den Plan.",
        rationale: "Opens loss-framed because that hook type ranks 1.6× above average in your account.", usedPatternIds: ["hook_type:loss_framed"] },
    ],
  };
  const music: Array<Record<string, unknown>> = [
    { file: "data/music/a.mp3", title: "Track A", artist: "Artist", mood: "energetic", available: true, previewUrl: "/data/music/a.mp3" },
    { file: "data/music/premium--Velvet.mp3", title: "Velvet", artist: "", mood: "premium", custom: true, available: true, previewUrl: "/data/music/premium--Velvet.mp3" },
  ];
  const broll: Array<Record<string, unknown>> = [
    { file: "/clips/Trading/chart.mp4", name: "trading_chart__x.mp4", preview: "", category: "Trading", tags: ["chart"], clipUrl: null, previewUrl: null },
    { file: "/clips/Lifestyle/beach.mp4", name: "beach_walk__y.mp4", preview: "", category: "Lifestyle", tags: ["beach"], clipUrl: null, previewUrl: null },
    { file: "/clips/Community/desk.mp4", name: "desk_talk__z.mp4", preview: "", category: "Community", tags: ["desk", "talk"], clipUrl: null, previewUrl: null,
      source: "classifier", confidence: 0.52, needsReview: true, classifiedAt: iso(3), description: "A person talks at a desk with a laptop." },
  ];
  const ingest = { running: false, total: 3, done: 3, errors: [] as unknown[], lastRunAt: iso(3), lastResult: "1 classified, 2 catalogued, 0 failed",
    log: [], categories: ["Trading", "Lifestyle", "Deep Work", "Community"], threshold: 0.7, inboxDir: "E:/data/broll/inbox" };
  const metaConnections: Array<Record<string, unknown>> = [
    { id: "meta_client_b", platform: "meta", label: "Client B", accountIds: ["456"], enabled: true, source: "dashboard", tokenHint: "…9f3a", createdAt: iso(600), updatedAt: iso(600) },
  ];
  // Empty until a test sets it up.
  const autopilot: Record<string, unknown> & { briefs: Array<Record<string, unknown>> } = {
    setup: null, auto: true, llmConfigured: true, writing: null, writeError: null,
    knows: { ads: 10, analysed: 0, briefs: 0, accounts: 1 }, briefs: [],
  };
  const team: { login: string | null; people: Array<Record<string, unknown>>; activity: Array<Record<string, unknown>>; unattributed: number } = { login: null, people: [], activity: [], unattributed: 2 };
  return { team, projects, versions, agent, broll, music, ingest, metaConnections, autopilot };
}

/** A brief waiting for approval, as the server sends it. */
export function autopilotBrief(): Record<string, unknown> {
  const b = {
    id: "brief_1", number: 1, status: "review", title: "Rules beat gut feeling", angle: "Discipline", persona: "Employees aged 25 to 45", painPoint: "Trades on impulse", promise: "A clear set of rules", tone: "professional",
    hooks: [{ text: "Handelst du noch nach Bauchgefühl?", idea: "A question that hurts a little" }, { text: "Hör auf zu raten.", idea: "A command" }, { text: "Die meisten Trader haben keinen Plan.", idea: "A bold claim" }],
    bodyDe: "Wir zeigen dir ein festes Regelwerk für jeden Handelstag.", ctaDe: "Klick jetzt auf den Link.", visualDirection: ["Desk with charts"], brollCategories: ["Trading"],
    why: "Your best ad opened with a question, so this brief keeps that and sharpens it.", tests: "Whether a question beats a command.", usedPatternIds: [], sourceAdIds: ["meta:1"], sourceBriefs: [], sources: ["Batch #004 Ad 24_Hook B"],
    presenter: { id: "presenter_1", name: "Anna Office", ownership: "private" }, createdAt: iso(1), videos: [], projectIds: [],
  };
  return { ...b, checks: checksFor(b) };
}
function checksFor(b: Record<string, unknown>) {
  const text = `${b.bodyDe} ${b.ctaDe}`;
  const bad = text.match(/garantiert\w*/i);
  return (b.hooks as unknown[]).map(() => ({ findings: bad ? [{ severity: "block", rule: "guarantee", match: bad[0], message: "Guarantees are not allowed for financial products." }] : [], chars: 300, seconds: 24 }));
}

/** `user`: the name sent along, still encoded. */
export interface ApiCall { method: string; path: string; body: unknown; user?: string }

const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="#4F46E5"/></svg>';

export async function mockApi(page: Page) {
  const brand: Record<string, unknown> = { name: "", primary: "#4F46E5", onPrimary: "#FFFFFF", background: "#0F172A", ctaText: "Jetzt mehr erfahren", font: "Arial" };
  const data = fixtures();
  const calls: ApiCall[] = [];
  const unexpected: string[] = [];
  // Performance "Do this today" state: snoozed cards and suggestions accepted from the page.
  const perf = { snoozed: new Set<string>(), accepted: new Set<string>() };

  await page.route("**/data/**", (route) => route.fulfill({ status: 404, body: "" }));
  let shortlist: string[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    let body: unknown = undefined;
    try { body = request.postDataJSON(); } catch { body = request.postData(); }
    calls.push({ method, path, body, user: request.headers()["x-team-user"] });
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    const project = (id: string) => data.projects.find((p) => p.id === id);
    let m: RegExpMatchArray | null;

    if (method === "GET" && path === "/api/team/me") return json({ login: data.team.login });
    if (method === "GET" && path === "/api/team") return json({ people: data.team.people, activity: data.team.activity, unattributed: data.team.unattributed });
    if (method === "GET" && path === "/api/autopilot") return json(data.autopilot);
    if (method === "PUT" && path === "/api/autopilot/setup") { data.autopilot.setup = body; return json({ ok: true }); }
    if (method === "PUT" && path === "/api/autopilot/auto") { data.autopilot.auto = (body as { on: boolean }).on; return json({ ok: true }); }
    if (method === "POST" && path === "/api/autopilot/learn") return json({ ok: true }, 202);
    if (method === "POST" && path === "/api/autopilot/briefs") { data.autopilot.briefs.unshift(autopilotBrief()); return json({ ok: true }, 202); }
    if ((m = path.match(/^\/api\/autopilot\/briefs\/([^/]+)(?:\/(\w+))?$/))) {
      const b = data.autopilot.briefs.find((x) => x.id === m![1])!;
      const sent = body as Record<string, unknown>;
      if (method === "PUT") { Object.assign(b, sent); return json({ checks: checksFor(b) }); }
      if (m[2] === "rewrite") { Object.assign(b, sent.content as object, { title: "Rewritten title", notes: [sent.note] }); return json({ ok: true }, 202); }
      if (m[2] === "skip") { Object.assign(b, { status: "skipped", skippedReason: sent.reason }); return json({ ok: true }); }
      if (m[2] === "approve") {
        const content = sent.content as { hooks: Array<{ text: string }> };
        Object.assign(b, content, { status: "approved", approvedBy: sent.by, approvedAt: new Date().toISOString(),
          videos: content.hooks.map((h, i) => ({ projectId: i ? `brief1_h${"abcde"[i]}` : "proj_ready", label: `Hook ${"ABCDE"[i]}`, hook: h.text, state: i ? "waiting" : "check", fileName: `B1_Rules_H${i + 1}_AF00000${i}.mp4`, code: `AF00000${i}`, ads: [] })) });
        return json({ ok: true, projectIds: [] });
      }
    }
    if (method === "GET" && path === "/api/projects") return json(data.projects);
    if (method === "GET" && (m = path.match(/^\/api\/projects\/([^/]+)$/))) {
      const p = project(m[1]);
      return p ? json(p) : json({ error: "Not found" }, 404);
    }
    if (method === "PUT" && (m = path.match(/^\/api\/projects\/([^/]+)\/metadata$/))) {
      const p = project(m[1]);
      if (!p) return json({ error: "Not found" }, 404);
      Object.assign(p, body as object, { updatedAt: new Date().toISOString() });
      for (const [k, v] of Object.entries(p)) if (v === null) delete (p as Record<string, unknown>)[k];
      return json(p);
    }
    if (method === "GET" && (m = path.match(/^\/api\/projects\/([^/]+)\/versions$/))) return json(data.versions[m[1]] ?? []);
    if (method === "PUT" && path === "/api/import/upload") {
      const at = new Date().toISOString();
      const p = { id: "import_1", title: url.searchParams.get("title") || "ad", scriptDe: "", introMs: 6000, avatarZoom: 1, aspectRatio: "4:5", fullAvatar: true,
        avatar: { heygenAvatarId: "", name: "Imported video" }, captions: { presetId: "none" }, music: { enabled: false }, status: "done", createdAt: at, updatedAt: at,
        hasSourceClip: true, imported: { from: "file", name: url.searchParams.get("name"), width: 1080, height: 1350 } };
      data.projects.unshift(p as never);
      return json(p);
    }
    if (method === "POST" && path === "/api/import/meta") return json({ projectId: "proj_ready", existing: false });
    if (path === "/api/brand") {
      if (method === "PUT") Object.assign(brand, body as object);
      return json(brand);
    }
    if (method === "PUT" && path === "/api/brand/logo") return json(Object.assign(brand, { logo: { version: "1", width: 400, height: 100 } }));
    if (method === "GET" && path === "/api/brand/logo") return route.fulfill({ contentType: "image/svg+xml", body: PICTURE });
    if (method === "GET" && path === "/api/overlays/image") return route.fulfill({ contentType: "image/svg+xml", body: PICTURE });
    if (method === "GET" && path.endsWith("/beats")) return json({ beats: [] });
    if (method === "GET" && path.endsWith("/caption-preview")) return json({ error: "Caption preview unavailable" }, 404);
    if (method === "POST" && path === "/api/render/cancel") {
      const p = project((body as { projectId: string }).projectId);
      if (p) p.status = p.outputFile ? "done" : "draft";
      return json({ ok: true });
    }
    if (method === "POST" && (m = path.match(/^\/api\/projects\/([^/]+)\/recaption$/))) {
      const p = project(m[1]);
      if (!p?.hasSourceClip) return json({ error: "No saved source clip" }, 400);
      p.status = "rendering";
      return json({ ok: true });
    }
    if (method === "POST" && (m = path.match(/^\/api\/projects\/([^/]+)\/(send|variants)$/))) {
      const p = project(m[1]);
      if (!p) return json({ error: "Not found" }, 404);
      Object.assign(p, body as object, { status: "generating" });
      const hooks = ((body as { hookVariants?: string[] }).hookVariants ?? []).filter((h) => h.trim());
      return json(m[2] === "variants" ? { ok: true, ids: [p.id, ...hooks.map((_, i) => `${p.id}_h${String.fromCharCode(98 + i)}`)] } : { ok: true });
    }
    if (method === "PUT" && path === "/api/music/upload") {
      const mood = url.searchParams.get("mood") ?? "corporate";
      const title = url.searchParams.get("title") || "Upload";
      const track = { file: `data/music/${mood}--${title}.mp3`, title, artist: "", mood, custom: true, available: true, previewUrl: `/data/music/${mood}--${title}.mp3` };
      data.music.push(track);
      return json({ ok: true, track });
    }
    if (method === "POST" && path.endsWith("/download")) return json({ ok: true });
    if (method === "GET" && path === "/api/avatars/shortlist") return json({ avatarIds: shortlist });
    if (method === "PUT" && path === "/api/avatars/shortlist") {
      shortlist = (body as { avatarIds: string[] }).avatarIds;
      return json({ avatarIds: shortlist, updatedAt: new Date().toISOString() });
    }
    if (method === "GET" && path === "/api/motion-presets") {
      return json([{ id: "calm", label: "Calm & natural", prompt: "relaxed posture, subtle hand movement", expressiveness: "less" }]);
    }
    if (method === "POST" && (m = path.match(/^\/api\/projects\/([^/]+)\/approval$/))) {
      const p = project(m[1]) as Record<string, unknown> | undefined;
      if (!p) return json({ error: "Not found" }, 404);
      const b = body as { state: string; by: string; comment?: string };
      const renderAt = (p.renderedAt as string | undefined) ?? (p.updatedAt as string);
      Object.assign(p, { renderedAt: renderAt, approval: { ...b, at: new Date().toISOString(), renderAt }, approved: b.state === "approved",
        exportName: p.exportName ?? "Concept" });
      return json({ project: p, exported: b.state === "approved" ? "video/approved/Concept.mp4" : undefined });
    }
    if (method === "GET" && path.endsWith("/export")) return route.fulfill({ status: 403, json: { error: "Not approved" } });
    if (method === "GET" && /\/export$/.test(path)) return route.fulfill({ body: "video", headers: { "content-type": "video/mp4", "content-disposition": "attachment; filename=video.mp4" } });
    if (method === "GET" && path.startsWith("/api/video/")) return route.fulfill({ status: 404, body: "" });
    if (method === "GET" && path.includes("/versions/") && path.endsWith("/video")) return route.fulfill({ status: 404, body: "" });
    if (method === "GET" && path === "/api/render-status") return json({ rendering: false });
    if (method === "GET" && path === "/api/caption-presets") {
      return json([
        { id: "meta-clean", name: "Meta Clean", fontFamily: "Arial", fontWeight: 600, fontSize: 32, color: "#fff", stroke: "none", shadow: "none", bottomPercent: 18, background: "rgba(0,0,0,.7)", mode: "phrase" },
        { id: "meta-bold", name: "Meta Bold", fontFamily: "Arial", fontWeight: 800, fontSize: 34, color: "#fff", stroke: "none", shadow: "none", bottomPercent: 20, mode: "word" },
        { id: "editorial-serif", name: "Editorial Serif", look: "premium", fontFamily: "Georgia, serif", fontWeight: 400, fontSize: 30, color: "#fff", stroke: "none", shadow: "none", bottomPercent: 14, mode: "phrase", phraseWords: 5, fadeMs: 140 },
        { id: "clean-corporate", name: "Clean Corporate", look: "premium", fontFamily: "Arial", fontWeight: 600, fontSize: 27, color: "#fff", stroke: "none", shadow: "none", bottomPercent: 13, background: "rgba(16,34,66,0.82)", mode: "phrase" },
      ]);
    }
    if (method === "GET" && path === "/api/music-tracks") return json(data.music);
    if (method === "GET" && path === "/api/broll/catalog") return json(data.broll);
    if (method === "GET" && path === "/api/broll/ingest") return json(data.ingest);
    if (method === "POST" && path === "/api/broll/ingest/run") { data.ingest.running = true; data.ingest.total = 1; data.ingest.done = 0; return json({ ok: true, ...data.ingest }); }
    if (method === "PUT" && path === "/api/broll/upload") {
      const name = url.searchParams.get("name") ?? "clip.mp4";
      const category = url.searchParams.get("category") ?? "auto";
      const file = category === "auto" ? `/inbox/${name}` : `/clips/${category}/${name}`;
      data.broll.push({ file, name, preview: "", category: category === "auto" ? "Unsorted" : category, tags: [], clipUrl: null, previewUrl: null, ...(category === "auto" ? { pending: true } : { source: "human", confidence: 1 }) });
      return json({ ok: true, file, name, category, bytes: 3 });
    }
    if (method === "POST" && path === "/api/broll/import") {
      const paths = (body as { paths: string[] }).paths;
      return json({ imported: paths.filter((p) => p.endsWith(".mp4")).map((p) => ({ source: p, file: `/inbox/${p.split(/[\\/]/).pop()}` })),
        skipped: paths.filter((p) => !p.endsWith(".mp4")).map((p) => ({ path: p, reason: "Not found" })), category: "auto" });
    }
    if (method === "POST" && path === "/api/broll/clips/category") {
      const { file, category } = body as { file: string; category: string };
      const clip = data.broll.find((c) => c.file === file);
      if (!clip) return json({ error: "Clip not found" }, 404);
      Object.assign(clip, { category, source: "human", confidence: 1, needsReview: false, file: file.replace(/\/clips\/[^/]+\//, `/clips/${category}/`) });
      return json(clip);
    }
    if (method === "GET" && path === "/api/studio-config") {
      return json({ scriptModel: "claude-test", voiceModel: "eleven_test", voiceLanguage: "German (de)", llmProvider: "anthropic",
        outputFolder: "video/test", services: { scripts: true, voice: true, avatar: true },
        defaultAvatar: { avatar_id: "av_1", avatar_name: "Anna Office", gender: "female", ownership: "public" } });
    }
    if (method === "GET" && path === "/api/avatars") {
      return json(url.searchParams.get("ownership") === "private"
        ? { avatars: [{ avatar_id: "my_twin", avatar_name: "My Twin", gender: "male", ownership: "private", default_voice_id: "myvoice01" }], ownership: "private", total: 1, page: 1, limit: 48, pages: 1 }
        : { avatars: [{ avatar_id: "av_1", avatar_name: "Anna Office", gender: "female", ownership: "public" }], ownership: "public", total: 1, page: 1, limit: 48, pages: 1 });
    }
    const avatarVoice = /^\/api\/heygen\/avatars\/([^/]+)\/voice$/.exec(path);
    if (method === "GET" && avatarVoice) {
      const own = avatarVoice[1] === "my_twin"
        ? { voice_id: "myvoice01", name: "Meine Stimme", gender: "male", language: "German", preview_audio_url: null, type: "private" }
        : { voice_id: "annavoice1", name: "Anna", gender: "female", language: "German", preview_audio_url: null, type: "public" };
      return json({ avatarId: avatarVoice[1], groupId: "g_" + avatarVoice[1], voice: own, voiceModel: "eleven_v4" });
    }
    if (method === "GET" && path === "/api/library/storage") {
      return json({ running: false, lastError: null, last: { at: iso(5), durationMs: 120, stored: 0, updated: 0, restored: 0, moved: 0, unchanged: 350, tooLarge: [], errors: [] },
        status: { files: 350, bytes: 621_000_000, byKind: { broll: { files: 169, bytes: 576_000_000 }, preview: { files: 169, bytes: 13_000_000 }, catalog: { files: 1, bytes: 90_000 }, music: { files: 11, bytes: 32_000_000 } } } });
    }
    if (method === "GET" && path === "/api/heygen/voices") {
      const type = url.searchParams.get("type") === "public" ? "public" : "private";
      const voices = type === "private"
        ? [{ voice_id: "myvoice01", name: "Meine Stimme", gender: "male", language: "German", preview_audio_url: null, type }]
        : [{ voice_id: "pubvoice01", name: "Sabine - Clear & Professional", gender: "female", language: "German", preview_audio_url: null, type }];
      return json({ voices, total: voices.length, type, language: type === "public" ? "German" : null });
    }
    if (method === "GET" && path === "/api/agent/state") {
      const sessions = data.agent.sessions.map((s) => {
        const last = s.messages[s.messages.length - 1];
        return { id: s.id, title: s.title, createdAt: s.createdAt, updatedAt: last?.at ?? s.createdAt, messageCount: s.messages.length, lastMessage: last };
      });
      return json({ sessions, jobs: data.agent.jobs, totalJobs: data.agent.jobs.length, workerRunning: data.agent.workerRunning });
    }
    if (method === "GET" && path === "/api/agent/sessions") return json(url.searchParams.get("archived") ? [] : { ids: [] });
    if (method === "GET" && (m = path.match(/^\/api\/agent\/sessions\/([^/]+)$/))) {
      const s = data.agent.sessions.find((x) => x.id === m![1]);
      return s ? json(s) : json({ error: "Chat not found" }, 404);
    }
    if (method === "POST" && (m = path.match(/^\/api\/agent\/sessions\/([^/]+)\/messages$/))) {
      const brief = body as { message: string; targetSeconds: number; autoProduce: boolean };
      return json({ id: "job_sent", sessionId: m[1], projectId: "agent_sent", brief: brief.message, targetSeconds: brief.targetSeconds,
        autoProduce: brief.autoProduce, status: "queued", stage: "script", createdAt: iso(0), updatedAt: iso(0), attempts: 0, events: [] });
    }
    if (method === "GET" && path === "/api/agent/jobs") return json({ jobs: [], total: data.agent.jobs.length, offset: 0, limit: 50 });
    if (method === "GET" && path === "/api/agent/worker") return json({ running: true, restarts: 0, startedAt: iso(10), lastExitCode: null, log: ["Video agent worker started"] });
    if (method === "POST" && path === "/api/agent/script-check") {
      const text = String((body as { scriptDe?: string }).scriptDe ?? "");
      const findings = [];
      const g = text.match(/garantier\w*/i); if (g) findings.push({ severity: "block", rule: "guarantee", match: g[0], message: "Guarantees are not allowed for financial products." });
      const c = text.match(/\bsicher\b/i); if (c) findings.push({ severity: "warn", rule: "certainty", match: c[0], message: "Implies certainty or safety; check the wording." });
      return json({ findings, chars: text.trim().length, minChars: 30, maxChars: 1500, seconds: Math.round(text.trim().length / 14 * 10) / 10, charsPerSecond: 14 });
    }
    if (method === "POST" && (m = path.match(/^\/api\/agent\/jobs\/([^/]+)\/reject$/))) {
      const job = data.agent.jobs.find((j) => j.id === m![1]) as Record<string, unknown> | undefined;
      if (job) { job.rejectedAt = new Date().toISOString(); job.rejectionNote = (body as { note: string }).note; }
      return json(job ?? { error: "Not found" }, job ? 200 : 404);
    }
    const report = performanceReport(path, url.searchParams);
    if (report) return json(report.body, report.status);
    if (method === "GET" && path === "/api/performance/overview") {
      const ad = (id: string, name: string, projectId?: string) => ({ id, accountId: "meta:1", platform: "meta", externalId: id.split(":")[1], name, campaignName: "Trading DE", projectId, variantKey: projectId ? "h1_c1_9x16" : undefined, firstSeen: "2026-10-01", lastSeen: "2026-10-30" });
      const score = (adId: string, over: Record<string, unknown>) => ({ adId, windowDays: 30, impressions: 40_000, spend: 600, hookRate: 0.25, holdRate: 0.3, ctr: 0.015, cpc: 1, cpa: 30, roas: 2.5, completionRate: 0.1, score: 0, percentile: 0.5, isWinner: false, isLoser: false, isFatigued: false, confidence: "high", computedAt: "2026-10-30T00:00:00Z", ...over });
      return json({
        accounts: [{ id: "meta:1", platform: "meta", externalId: "1", name: "Meta (CSV import)", status: "csv", lastSyncAt: "2026-10-30T08:00:00Z" }],
        leaderboard: [
          { ...score("meta:1", { score: 1.2, percentile: 1, isWinner: true, hookRate: 0.38 }), ad: ad("meta:1", "proj_1_h1_c1_9x16", "proj_1"), projectTitle: "Workday planning",
            diagnosis: { verdict: "strong", fix: "clone", strongStages: ["hook"], summary: "Above average on hook with no weak stage → scale it and brief more ads like it.", stages: [
              { stage: "hook", value: 0.38, baseline: 0.18, ratio: 2.1, level: "strong" }, { stage: "hold", value: 0.3, baseline: 0.3, ratio: 1, level: "ok" },
              { stage: "ctr", value: 0.015, baseline: 0.015, ratio: 1, level: "ok" }, { stage: "cpa", value: 30, baseline: 30, ratio: 1, level: "ok" }] } },
          { ...score("meta:2", { score: -1.1, percentile: 0, isLoser: true, hookRate: 0.11 }), ad: ad("meta:2", "Old creative"),
            diagnosis: { verdict: "weak_hook", fix: "new_hook", weakStage: "hook", strongStages: [], summary: "Weak hook (0.4× avg) → write a new hook, keep body and CTA.", stages: [
              { stage: "hook", value: 0.11, baseline: 0.3, ratio: 0.4, level: "weak" }, { stage: "hold", value: 0.3, baseline: 0.3, ratio: 1, level: "ok" },
              { stage: "ctr", value: 0.015, baseline: 0.015, ratio: 1, level: "ok" }, { stage: "cpa", value: 30, baseline: 30, ratio: 1, level: "ok" }] } },
          { ...score("meta:3", { score: 0.1, confidence: "low", impressions: 300, spend: 4 }), ad: ad("meta:3", "Tiny test"),
            diagnosis: { verdict: "needs_data", fix: "wait", strongStages: [], needs: { impressions: 700, spend: 16 }, summary: "Too early to judge: needs ~€16 more spend and ~700 more impressions.", stages: [] } },
        ],
        imports: [{ file: "meta-october.csv", platform: "meta", rows: 90, importedAt: "2026-10-30T08:00:00Z" }],
        inbox: { dir: "data/performance/inbox", files: ["meta-october.csv"] }, latestMetricDate: "2026-10-30",
        projects: [{ id: "proj_1", title: "Workday planning" }], syncing: false,
        meta: { configured: true, accountIds: ["123", "456"], apiVersion: "v21.0", conversionActions: ["purchase"], connections: [
          { id: "env", platform: "meta", label: "From .env", accountIds: ["123"], apiVersion: "v21.0", enabled: true, source: "env", tokenHint: "…abcd", createdAt: "", updatedAt: "" },
          ...data.metaConnections,
        ] },
        google: { configured: true, customerIds: ["1234567890"], apiVersion: "v19", loginCustomerId: "9999999999" },
        normalization: { balanced: true, notes: ["Scores are ranked within each platform and account; compare percentiles and flags across platforms, never raw hook rates."], platforms: [
          { platform: "meta", accounts: 1, ads: 3, eligible: 2, winners: 1, losers: 1, fatigued: 0, spend: 1204, meanHookRate: 0.247, meanHoldRate: 0.3, meanCtr: 0.015, meanCpa: 30, meanPercentile: 0.5, hookRateNote: "3-second plays ÷ impressions", holdRateNote: "ThruPlays ÷ 3-second plays" },
        ] },
        nightly: { enabled: true, hour: 3, lastRun: "2026-10-30", lastResult: "ok" },
        teardown: { llmConfigured: true, auto: true, maxPerRun: 10, running: false, whisper: false, creativesDir: "data/performance/creatives", competitorsDir: "data/performance/competitors", counts: { done: 6, needsTranscript: 1, errors: 0, competitors: 1 } },
        patternsUpdatedAt: "2026-10-30T08:05:00Z", openSuggestions: 3,
        today: [
          { id: "sync:2026-10-30", kind: "sync", tone: "neutral", title: "Your data stops on 30 Oct, 27 days ago", body: "Every number on this page is that old. Sync to judge the ads that are running now.",
            primary: { type: "sync", label: "Sync now" }, secondary: [] },
          { id: "kill_1", suggestionId: "kill_1", adId: "meta:2", kind: "pause", tone: "danger", title: 'Pause "Old creative"', body: "Bottom of its account over 30 days with €600 already spent.",
            why: "hook rate 11.0% vs 21.0%", impactEur: 140, impactLabel: "€140/week at risk",
            primary: { type: "link", href: "https://adsmanager.facebook.com/adsmanager/manage/ads?act=1&selected_ad_ids=2", label: "Pause in Ads Manager" },
            secondary: [{ type: "mark_done", label: "Mark paused" }, { type: "brief", fix: "new_hook", label: "Brief new hooks" }] },
          { id: "fix:meta:4:new_cta", adId: "meta:4", kind: "fix", tone: "warning", title: 'New CTA for "Mid ad"', body: "Strong hook (1.8× avg), weak CTR (0.5× avg) → try a new CTA.",
            impactEur: 90, impactLabel: "€90/week spend", primary: { type: "brief", fix: "new_cta", label: "Brief new CTAs" }, secondary: [] },
          { id: "teardowns", kind: "teardowns", tone: "neutral", title: "1 winner not analysed yet", body: "A teardown explains why an ad wins.", primary: { type: "teardowns", label: "Run teardowns" }, secondary: [] },
        ].filter((a) => !perf.snoozed.has(a.id) && !(a.suggestionId && perf.accepted.has(a.suggestionId))),
        changes: { ready: true, since: "2026-10-23", until: "2026-10-30", newWinners: [{ adId: "meta:1", name: "proj_1_h1_c1_9x16" }], lostWinners: [], newlyFatigued: [],
          newLosers: [{ adId: "meta:2", name: "Old creative" }], spend: { before: 1000, after: 1204 }, cpa: { before: 32, after: 30 } },
        doneActions: [
          ...(perf.accepted.has("kill_1") ? [{ id: "kill_1", kind: "ad_to_kill", title: 'Pause "Old creative"', body: "Bottom of its account.", rationale: "hook rate 11.0% vs 21.0%", patternIds: [], exampleAdIds: ["meta:2"], score: 1,
            status: "accepted", createdAt: "2026-10-30T08:05:00Z", acceptedAt: "2026-11-26T08:00:00Z", outcome: { status: "pending", summary: "The cited ad has no fresh scores yet.", measuredAt: "2026-11-26T08:00:00Z", adIds: ["meta:2"] } }] : []),
          { id: "refresh_1", kind: "refresh_hook", title: 'Refresh the hook of "Tired ad"', body: "Still a winner but fading.", rationale: "hook rate 20.0% vs 21.0%", patternIds: [], exampleAdIds: ["meta:3"], score: 1,
            status: "accepted", createdAt: "2026-10-20T00:00:00Z", acceptedAt: "2026-10-20T00:00:00Z",
            outcome: { status: "improved", summary: "hook 20.0% → 26.0% · CTR 1.0% → 1.2% · CPA -5% since 2026-10-20", measuredAt: "2026-10-30T08:05:00Z", adIds: ["meta:3"] } },
        ],
      });
    }
    if (method === "POST" && path === "/api/performance/ask") {
      const { adId } = body as { question: string; adId?: string };
      return json(adId
        ? { answer: "Old creative loses in the first 3 seconds: hook rate 11% vs 25% in the account; hold and CTR are average.", citedAdIds: [adId], followUp: { adId, fix: "new_hook", label: "Brief new hooks" } }
        : { answer: "Your winner proj_1_h1_c1_9x16 opens with a loss-framed hook (38% hook rate vs 25%). Old creative is the weakest ad.", citedAdIds: ["meta:1", "meta:2"], followUp: { adId: "meta:1", fix: "clone", label: "Brief more ads like it" } });
    }
    if (method === "POST" && (m = path.match(/^\/api\/performance\/actions\/([^/]+)\/snooze$/))) {
      perf.snoozed.add(decodeURIComponent(m[1]));
      return json({ ok: true, until: "2026-12-03T00:00:00Z" });
    }
    if (method === "POST" && (m = path.match(/^\/api\/performance\/suggestions\/([^/]+)\/(accept|dismiss|reopen)$/))) {
      const id = decodeURIComponent(m[1]);
      if (m[2] === "accept") perf.accepted.add(id); else perf.accepted.delete(id);
      return json({ ok: true });
    }
    if (method === "GET" && path === "/api/performance/suggestions") {
      const status = (url.searchParams.get("status") ?? "open,accepted").split(",");
      const kinds = url.searchParams.get("kind")?.split(",");
      const projectId = url.searchParams.get("projectId");
      const base = { patternIds: [] as string[], exampleAdIds: [] as string[], score: 1, status: "open" as const, createdAt: "2026-10-30T08:05:00Z" };
      const all = projectId
        ? projectId === "proj_ready" ? [
            { ...base, id: "variant_1", kind: "variant_to_render", projectId, title: "Push variant h1_c1_9x16", body: "Of 2 linked variants, h1_c1_9x16 ranks highest (hook 38.0%, CTR 2.1%).", rationale: "Percentile 100% vs 20% in the account", exampleAdIds: ["meta:1", "meta:2"] },
            { ...base, id: "pacing_1", kind: "pacing", projectId, title: "Cut faster: winners average more B-roll cuts", body: "This project has 1 cuts per 10 s; the 4 winning ads average 5.0.", rationale: "Winners' mean pacing 5.0 cuts/10 s" },
          ] : []
        : [
            { ...base, id: "scale_1", kind: "ad_to_scale", projectId: "proj_1", title: 'Scale "proj_1_h1_c1_9x16"', body: "Top of its account on the composite score with high confidence.", rationale: "hook rate 38.0% vs 21.0% · CPA €14.00 vs €31.00 · €600 spend", exampleAdIds: ["meta:1"] },
            { ...base, id: "kill_1", kind: "ad_to_kill", title: 'Pause "Old creative"', body: "Bottom of its account over 30 days with €600 already spent.", rationale: "hook rate 11.0% vs 21.0%", exampleAdIds: ["meta:2"], status: "dismissed" as const },
            { ...base, id: "refresh_1", kind: "refresh_hook", title: 'Refresh the hook of "Tired ad"', body: "Still a winner but fading.", rationale: "hook rate 20.0% vs 21.0%", exampleAdIds: ["meta:3"], status: "accepted" as const, acceptedAt: "2026-10-20T00:00:00Z",
              outcome: { status: "improved", summary: "hook 20.0% → 26.0% · CTR 1.0% → 1.2% · CPA -5% since 2026-10-20", measuredAt: "2026-10-30T08:05:00Z", adIds: ["meta:3"] } },
            { ...base, id: "hook_1", kind: "hook", title: "Open with a loss framed hook", body: "Like „Hast du den NVDA-Run verpasst?“ — same mechanism, new angle or ticker.", rationale: 'Hook type "loss_framed" ranks 1.6× higher than average (n=6, 50% winners).', patternIds: ["hook_type:loss_framed"] },
            { ...base, id: "angle_1", kind: "angle", title: 'Lead with the "fomo" angle', body: "Frame the whole ad around fomo; it ranks 1.5× above average.", rationale: 'Angle "fomo" ranks 1.5×', patternIds: ["angle:fomo"] },
          ];
      return json({ suggestions: all.filter((s) => status.includes(s.status) && (!kinds || kinds.includes(s.kind))) });
    }
    if (method === "GET" && path === "/api/performance/briefings") {
      return json({ briefings: [{
        id: "kb_2026_10_30_01_verpasste_chancen", angle: "Verpasste Chancen: Der Markt wartet nicht", persona: "Männer 25–45, angestellt, konsumieren Finfluencer-Content", painPoint: "Sieht andere verdienen", promise: "System statt Bauchgefühl", tone: "Direkt",
        visualDirection: ["Charts", "Laptop"], hookConcepts: ["Loss-Frame Frage: Wie viel hat dich dein Zögern gekostet?", "Call-out: Wenn du seit Monaten nur zuschaust…"], bodyConcept: "Regeln statt raten.", ctaConcepts: ["Kostenloses Erstgespräch"],
        source: "meta-analysis", usedPatternIds: ["hook_type:loss_framed"], file: "data/briefings/kb_2026_10_30_01_verpasste_chancen.json", createdAt: "2026-10-30T09:00:00Z",
      }] });
    }
    if (method === "POST" && path === "/api/performance/briefings") {
      const count = (body as { count?: number }).count ?? 3;
      return json({ generated: Array.from({ length: count }, (_, i) => ({ file: `data/briefings/kb_2026_10_30_0${i + 2}_x.json`, id: `kb_${i}`, angle: `Angle ${i + 1}`, hookConcepts: ["h"], usedPatternIds: [] })) });
    }
    if (method === "GET" && path === "/api/performance/patterns") {
      return json({
        updatedAt: "2026-10-30T08:05:00Z", promptBlock: "<winning_patterns>\n- [hook_type:loss_framed] …\n</winning_patterns>",
        hooks: [{ adId: "meta:1", adName: "proj_1_h1_c1_9x16", hookText: "Hast du den NVDA-Run verpasst?", hookType: "loss_framed", percentile: 1 }],
        patterns: [
          { id: "hook_type:loss_framed", dimension: "hook_type", value: "loss_framed", sampleSize: 6, winnerShare: 0.5, lift: 1.6, hookLift: 1.4, direction: "positive", evidence: [{ adId: "meta:1", adName: "proj_1_h1_c1_9x16", percentile: 1, hookText: "Hast du den NVDA-Run verpasst?", isWinner: true }], summaryEn: 'Hook type "loss_framed" ranks 1.6× higher than average · 1.4× hook rate (n=6, 50% winners).', summaryDe: "…", updatedAt: "2026-10-30T08:05:00Z", disabled: false },
          { id: "hook_type:bold_claim", dimension: "hook_type", value: "bold_claim", sampleSize: 6, winnerShare: 0, lift: 0.4, direction: "negative", evidence: [], summaryEn: 'Hook type "bold_claim" ranks below average (0.4×) (n=6); avoid unless the brief demands it.', summaryDe: "…", updatedAt: "2026-10-30T08:05:00Z", disabled: true },
        ],
      });
    }
    if (method === "POST" && (m = path.match(/^\/api\/performance\/patterns\/([^/]+)\/toggle$/))) return json({ ok: true, disabled: (body as { disabled?: boolean }).disabled !== false });
    if (method === "GET" && (m = path.match(/^\/api\/performance\/ads\/([^/]+)\/brief$/))) {
      return json({ brief: `Vorlage: „${decodeURIComponent(m[1])}“ · Aufgabe: ${url.searchParams.get("fix") ?? "default"}` });
    }
    if (method === "GET" && (m = path.match(/^\/api\/performance\/ads\/([^/]+)\/teardown$/))) {
      if (m[1] !== "meta%3A1" && m[1] !== "meta:1") return json({ error: "No teardown yet" }, 404);
      return json({
        adId: "meta:1", source: "own", status: "done", adName: "proj_1_h1_c1_9x16", projectId: "proj_1", transcriptDe: "Hast du den NVDA-Run verpasst? Dann kennst du das Gefühl. Hol dir den Plan.",
        structure: { hookText: "Hast du den NVDA-Run verpasst?", bodyText: "Dann kennst du das Gefühl.", ctaText: "Hol dir den Plan.", hookType: "loss_framed", angle: "fomo", persona: "beginner", emotionalTrigger: "fear", claimStructure: "promise", ctaStyle: "direct", addressForm: "du", usesNumbers: false, hookNote: "Loss framing with a concrete ticker." },
        visual: { visualStyle: "mixed", cutsPer10s: 4, hasTextOverlay: true, musicEnergy: "medium", durationS: 28 }, model: "claude-test", createdAt: "2026-10-30T08:00:00Z", updatedAt: "2026-10-30T08:00:00Z",
      });
    }
    if (method === "POST" && path === "/api/performance/teardowns/run") {
      const ids = (body as { adIds?: string[] }).adIds;
      return json({ candidates: ids?.length ?? 4, done: ids?.length ?? 3, needsTranscript: ids ? 0 : 1, errors: 0, skipped: 0, llmCalls: ids?.length ?? 3, patterns: 2, items: (ids ?? ["meta:1"]).map((adId) => ({ adId, status: "done" })) });
    }
    if (method === "GET" && (m = path.match(/^\/api\/performance\/ads\/([^/]+)\/series$/))) {
      return json({ ad: { id: m[1] }, series: Array.from({ length: 7 }, (_, i) => ({ date: `2026-10-2${i + 1}`, impressions: 1000, spend: 20, hookRate: 0.2 + i * 0.02, ctr: 0.01 })) });
    }
    if (method === "GET" && path === "/api/performance/projects") return json({ proj_ready: { ads: 2, winners: 1, fatigued: 0, spend: 1234.5, impressions: 80_000, bestHookRate: 0.38, bestCtr: 0.021, bestVariantKey: "h1_c1_9x16" } });
    if (method === "POST" && path === "/api/performance/settings") return json({ ok: true, nightlyEnabled: (body as { nightlyEnabled?: boolean }).nightlyEnabled ?? true });
    if (method === "GET" && path === "/api/performance/connections") return json({ connections: data.metaConnections });
    if (method === "POST" && path === "/api/performance/connections") {
      const b = body as { label: string; accountIds: string; accessToken?: string };
      const c = { id: `meta_${data.metaConnections.length + 1}`, platform: "meta", label: b.label, accountIds: b.accountIds.split(/[,\s]+/).filter(Boolean).map((x) => x.replace(/^act_/, "")), enabled: true, source: "dashboard", tokenHint: `…${(b.accessToken ?? "").slice(-4)}`, createdAt: iso(0), updatedAt: iso(0) };
      data.metaConnections.push(c);
      return json({ ok: true, connection: c });
    }
    if (method === "POST" && path === "/api/performance/connections/test") {
      const b = body as { accessToken?: string; id?: string };
      if (b.accessToken === "bad-token") return json({ error: "Meta API: Invalid OAuth access token (code 190)" }, 400);
      return json({ ok: true, accounts: [{ id: "456", name: "Client B DE", currency: "EUR" }] });
    }
    if (method === "PUT" && (m = path.match(/^\/api\/performance\/connections\/([^/]+)$/))) {
      const c = data.metaConnections.find((x) => x.id === m![1]);
      if (!c) return json({ error: "Connection not found" }, 404);
      Object.assign(c, body as Record<string, unknown>);
      return json({ ok: true, connection: c });
    }
    if (method === "DELETE" && (m = path.match(/^\/api\/performance\/connections\/([^/]+)$/))) {
      data.metaConnections.splice(data.metaConnections.findIndex((x) => x.id === m![1]), 1);
      return json({ ok: true });
    }
    if (method === "POST" && path === "/api/performance/sync") return json({ files: [{ file: "meta-october.csv", status: "unchanged" }], accounts: [], adsScored: 3, winners: 1, losers: 1, fatigued: 0, linked: 1, at: "2026-10-30T09:00:00Z" });
    if (method === "POST" && (m = path.match(/^\/api\/performance\/ads\/([^/]+)\/link$/))) return json({ ok: true, ad: { id: m[1], projectId: (body as { projectId?: string }).projectId } });

    unexpected.push(`${method} ${path}`);
    return json({ error: `Not mocked: ${method} ${path}` }, 501);
  });

  return { data, calls, unexpected };
}
