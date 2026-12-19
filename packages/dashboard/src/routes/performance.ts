import fs from "node:fs";
import path from "node:path";
import type express from "express";
import { ADS_DIR, REPO_ROOT } from "@ai-ads/core";
import {
  COMPETITORS_DIR, CREATIVES_DIR, ENV_CONNECTION_ID, GoogleAdsAdapter, INBOX_DIR, MetaAdapter, PerformanceStore, googleConfigFromEnv, loadKbForPrompt,
  evaluateOutcomes, metaAdapters, metaConfigFor, metaConnections, normalizationReport, normalizeConnectionInput, projectSuggestionsFor, redactConnection,
  refreshSuggestions, runTeardowns, snapshotFor, startNightlySync, syncAll, winningHooks, diagnoseAll, briefFromAd, todayActions, changesSince, deliveryStoppedOn, askContext, sanitizeAnswer,
  type AdDiagnosis, type AdScore, type DiagnosisFix, type MetaConnectionInput, type PlatformAd, type SuggestionKind, type SyncReport, type TeardownReport,
} from "@ai-ads/performance";
import { generateAndSaveBriefings, listKbBriefings } from "../../../pipeline/src/briefings-from-kb.js";
import { suggestPerformanceScripts } from "../../../pipeline/src/performance-scripts.js";
import { askPerformance } from "../../../pipeline/src/performance-ask.js";
import { asyncHandler, rejectCrossSite } from "../http.js";
import { llmConfigured, teardownDeps } from "../teardown-deps.js";
import type { MetaVideoLookup } from "./imports.js";
import { registerPerformanceReportRoutes } from "./performance-report.js";
import { PROJECT_ID } from "./projects.js";

export interface LeaderboardRow extends AdScore {
  ad: PlatformAd;
  projectTitle?: string;
  diagnosis?: AdDiagnosis;
}

const FIXES: DiagnosisFix[] = ["new_hook", "pacing", "new_cta", "landing_page", "clone", "wait"];

function projectTitles(): Map<string, string> {
  const titles = new Map<string, string>();
  try {
    for (const dir of fs.readdirSync(ADS_DIR, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(ADS_DIR, dir.name, "metadata.json"), "utf8")) as { title?: string };
        titles.set(dir.name, meta.title ?? dir.name);
      } catch { titles.set(dir.name, dir.name); }
    }
  } catch { /* no projects yet */ }
  return titles;
}

/** A numeric setting; a stored 0 is a real value ("no LLM calls"), only a missing or non-numeric one falls back. */
function numberSetting(store: PerformanceStore, key: string, fallback: number): number {
  const raw = store.setting(key);
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function countTeardowns(store: PerformanceStore) {
  const counts = { done: 0, needsTranscript: 0, errors: 0, competitors: 0 };
  for (const t of store.teardowns()) {
    if (t.source === "competitor") counts.competitors++;
    if (t.status === "done") counts.done++; else if (t.status === "needs_transcript") counts.needsTranscript++; else counts.errors++;
  }
  return counts;
}

/** Ad performance: CSV inbox + Meta Marketing API sync (manual and nightly), leaderboard, manual project links, teardowns and the patterns KB. */
export function registerPerformanceRoutes(app: express.Express): {
  close: () => void; metaVideo: MetaVideoLookup;
  /** Called after every sync, once the ads it found have been analysed. */
  onSynced: (listener: () => void) => void;
  /** Analyses these ads now (waits for a run that is already going). */
  analyse: (adIds: string[]) => Promise<TeardownReport>;
} {
  const store = new PerformanceStore();
  const reports = registerPerformanceReportRoutes(app, store);
  // Meta connections are read on every sync, so one added in the dashboard is picked up without a restart.
  const connections = () => metaConnections(store);
  const googleConfig = googleConfigFromEnv();
  const google = googleConfig ? new GoogleAdsAdapter(googleConfig) : undefined;
  let current: Promise<SyncReport> | undefined;
  let lastReport: SyncReport | undefined;
  let teardownCurrent: Promise<TeardownReport> | undefined;
  let lastTeardown: TeardownReport | undefined;
  const deps = teardownDeps();
  const syncedListeners: Array<() => void> = [];

  const runTeardown = (adIds?: string[]) => {
    if (teardownCurrent) return teardownCurrent;
    const maxLlmCalls = numberSetting(store, "teardownMaxPerRun", 10);
    teardownCurrent = runTeardowns(store, deps, { adIds, maxLlmCalls }).then((r) => { lastTeardown = r; return r; }).finally(() => { teardownCurrent = undefined; });
    return teardownCurrent;
  };
  const runSync = () => {
    if (current) return current;
    current = syncAll(store, { adapters: metaAdapters(store), google }).then((r) => {
      lastReport = r;
      // Audience slices, ad copy and pictures take another dozen Meta calls; the page shows the numbers meanwhile.
      void reports.refreshInsights();
      // Teardowns spend LLM credits, so they run after the sync response and only when a provider key exists.
      const analysed = store.setting("teardownAuto", "1") === "1" && llmConfigured() ? runTeardown().catch(() => {}) : Promise.resolve();
      void analysed.then(() => { for (const listener of syncedListeners) listener(); }).catch((err) => console.error("[performance] after sync:", err));
      return r;
    }).finally(() => { current = undefined; });
    return current;
  };
  const nightly = startNightlySync(store, runSync);
  const metaOverview = () => {
    const all = connections();
    const enabled = all.filter((c) => c.enabled);
    return {
      configured: enabled.length > 0,
      connections: all.map(redactConnection),
      accountIds: [...new Set(enabled.flatMap((c) => c.accountIds))],
      apiVersion: enabled[0] ? metaConfigFor(enabled[0]).apiVersion : undefined,
      conversionActions: enabled[0] ? metaConfigFor(enabled[0]).conversionActions : [],
    };
  };

  /* ---- Meta connections: one token + its ad accounts per business, managed from the dashboard ---- */
  app.get("/api/performance/connections", (_req, res) => { res.json({ connections: connections().map(redactConnection) }); });

  app.post("/api/performance/connections", (req, res) => {
    try {
      const c = normalizeConnectionInput((req.body ?? {}) as MetaConnectionInput);
      store.saveConnection(c);
      res.json({ ok: true, connection: redactConnection(c) });
    } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : String(err) }); }
  });

  app.put("/api/performance/connections/:id", (req, res) => {
    const id = req.params.id;
    if (id === ENV_CONNECTION_ID) { res.status(400).json({ error: "This connection comes from .env; edit the file and restart the dashboard" }); return; }
    const existing = connections().find((c) => c.id === id);
    if (!existing) { res.status(404).json({ error: "Connection not found" }); return; }
    try {
      const c = normalizeConnectionInput((req.body ?? {}) as MetaConnectionInput, existing);
      store.saveConnection(c);
      res.json({ ok: true, connection: redactConnection(c) });
    } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : String(err) }); }
  });

  app.delete("/api/performance/connections/:id", (req, res) => {
    const id = req.params.id;
    if (id === ENV_CONNECTION_ID) { res.status(400).json({ error: "Remove META_ACCESS_TOKEN from .env to drop this connection" }); return; }
    if (!store.deleteConnection(id)) { res.status(404).json({ error: "Connection not found" }); return; }
    res.json({ ok: true });
  });

  /** Lists the ad accounts a token can read. Body: the form values; `id` alone (or with a blank token) tests the saved token. */
  app.post("/api/performance/connections/test", asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as MetaConnectionInput & { id?: string };
    const existing = body.id ? connections().find((c) => c.id === body.id) : undefined;
    try {
      const c = normalizeConnectionInput({ ...body, label: body.label || existing?.label || "Test" }, existing);
      const accounts = await new MetaAdapter(metaConfigFor(c)).listAccounts();
      res.json({ ok: true, accounts: accounts.map((a) => ({ id: a.externalId, name: a.name, currency: a.currency, timezone: a.timezone })) });
    } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : String(err) }); }
  }));

  app.get("/api/performance/overview", (_req, res) => {
    const titles = projectTitles();
    const ads = store.ads();
    const adsById = new Map(ads.map((a) => [a.id, a]));
    const scores = store.scores();
    const diagnoses = diagnoseAll(scores, ads);
    const latestMetricDate = store.latestMetricDate();
    const accountSuggestionList = store.suggestions({ projectId: null, kind: ["ad_to_scale", "ad_to_kill", "refresh_hook"] });
    const accounts = store.accounts();
    const lastSyncAt = accounts.map((a) => a.lastSyncAt).filter((x): x is string => !!x).sort().at(-1);
    const nowIso = new Date().toISOString();
    const today = todayActions({
      scores, ads, accounts, diagnoses, suggestions: accountSuggestionList, teardowns: store.teardowns(),
      activity: store.spendActivity(latestMetricDate), latestMetricDate, snoozed: store.snoozedActions(), llmConfigured: llmConfigured(), lastSyncAt, now: nowIso,
    });
    // Actions the user took (accepted suggestions), newest first, with their measured outcome.
    const doneActions = store.suggestions({ projectId: null, status: ["accepted"] })
      .sort((a, b) => (b.acceptedAt ?? b.createdAt).localeCompare(a.acceptedAt ?? a.createdAt)).slice(0, 8);
    const leaderboard: LeaderboardRow[] = scores.flatMap((s) => {
      const ad = adsById.get(s.adId);
      return ad ? [{ ...s, ad, projectTitle: ad.projectId ? titles.get(ad.projectId) : undefined, diagnosis: diagnoses.get(s.adId) }] : [];
    });
    let inboxFiles: string[] = [];
    try { inboxFiles = fs.readdirSync(INBOX_DIR).filter((f) => /\.(csv|tsv)$/i.test(f)); } catch { /* inbox not created yet */ }
    res.json({
      accounts,
      leaderboard,
      imports: store.imports(),
      inbox: { dir: path.relative(REPO_ROOT, INBOX_DIR).replace(/\\/g, "/"), files: inboxFiles },
      latestMetricDate,
      today,
      deliveryStoppedOn: deliveryStoppedOn(latestMetricDate, lastSyncAt, nowIso),
      changes: changesSince(store.scoreHistory(), ads),
      doneActions,
      projects: [...titles.entries()].map(([id, title]) => ({ id, title })),
      syncing: !!current,
      meta: metaOverview(),
      google: {
        configured: !!googleConfig,
        customerIds: googleConfig?.customerIds ?? [],
        apiVersion: googleConfig?.apiVersion,
        loginCustomerId: googleConfig?.loginCustomerId,
      },
      normalization: normalizationReport(store.scores(), store.ads()),
      nightly: {
        enabled: store.setting("nightlyEnabled", "1") === "1",
        hour: 3,
        lastRun: store.setting("nightlyLastRun"),
        lastResult: store.setting("nightlyLastResult"),
      },
      lastReport,
      teardown: {
        llmConfigured: llmConfigured(),
        auto: store.setting("teardownAuto", "1") === "1",
        maxPerRun: numberSetting(store, "teardownMaxPerRun", 10),
        running: !!teardownCurrent,
        whisper: !!process.env.WHISPER_CMD?.trim(),
        creativesDir: path.relative(REPO_ROOT, CREATIVES_DIR).replace(/\\/g, "/"),
        competitorsDir: path.relative(REPO_ROOT, COMPETITORS_DIR).replace(/\\/g, "/"),
        counts: countTeardowns(store),
        last: lastTeardown,
      },
      patternsUpdatedAt: store.setting("patternsUpdatedAt"),
      openSuggestions: store.suggestions({ projectId: null, status: ["open"] }).length,
    });
  });

  /** "Ask about your data": one LLM call over a compact snapshot; cited ads are checked against it. */
  app.post("/api/performance/ask", asyncHandler(async (req, res) => {
    const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
    if (!question) { res.status(400).json({ error: "Ask a question first" }); return; }
    if (question.length > 500) { res.status(400).json({ error: "Keep the question under 500 characters" }); return; }
    if (!llmConfigured()) { res.status(400).json({ error: "No LLM key configured (ANTHROPIC_API_KEY or OPENROUTER_API_KEY)" }); return; }
    const scores = store.scores();
    if (!scores.length) { res.status(400).json({ error: "No ad data yet. Sync first." }); return; }
    const ads = store.ads();
    const latestMetricDate = store.latestMetricDate();
    const lastSyncAt = store.accounts().map((a) => a.lastSyncAt).filter((x): x is string => !!x).sort().at(-1);
    const focusAdId = typeof req.body?.adId === "string" && scores.some((s) => s.adId === req.body.adId) ? req.body.adId as string : undefined;
    const context = askContext({
      scores, ads, diagnoses: diagnoseAll(scores, ads), activity: store.spendActivity(latestMetricDate), patterns: store.patterns(),
      disabledPatternIds: store.disabledPatternIds(), changes: changesSince(store.scoreHistory(), ads), latestMetricDate,
      deliveryStoppedOn: deliveryStoppedOn(latestMetricDate, lastSyncAt, new Date().toISOString()), focusAdId,
    });
    try { res.json(sanitizeAnswer(await askPerformance(question, context), context)); }
    catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : String(err) }); }
  }));

  /** Hides a "Do this today" card for `days` days (default 7). */
  app.post("/api/performance/actions/:id/snooze", (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.body?.days) || 7));
    const until = new Date(Date.now() + days * 86_400_000).toISOString();
    store.snoozeAction(req.params.id, until);
    res.json({ ok: true, until });
  });

  app.get("/api/performance/patterns", (_req, res) => {
    const disabled = store.disabledPatternIds();
    res.json({
      patterns: store.patterns().map((p) => ({ ...p, disabled: disabled.has(p.id) })),
      hooks: winningHooks(store.teardowns(), store.scores(), 5),
      updatedAt: store.setting("patternsUpdatedAt"),
      promptBlock: loadKbForPrompt(store),
    });
  });

  app.post("/api/performance/patterns/:id/toggle", (req, res) => {
    const id = req.params.id;
    if (!store.patterns().some((p) => p.id === id)) { res.status(404).json({ error: "Pattern not found" }); return; }
    store.setPatternDisabled(id, req.body?.disabled !== false);
    res.json({ ok: true, disabled: store.disabledPatternIds().has(id) });
  });

  /**
   * ?projectId=… computes and persists that project's final-review suggestions (accept/dismiss look them up
   * in the store); without it, account + brief suggestions. The write is why another site may not trigger it.
   */
  app.get("/api/performance/suggestions", rejectCrossSite, (req, res) => {
    const projectId = typeof req.query.projectId === "string" && req.query.projectId.trim() ? req.query.projectId.trim() : undefined;
    const kinds = typeof req.query.kind === "string" && req.query.kind ? (req.query.kind.split(",") as SuggestionKind[]) : undefined;
    const status: Array<"open" | "accepted" | "dismissed"> = typeof req.query.status === "string" && req.query.status ? (req.query.status.split(",") as Array<"open" | "accepted" | "dismissed">) : ["open", "accepted"];
    if (projectId) {
      if (!PROJECT_ID.test(projectId) || !fs.existsSync(path.join(ADS_DIR, projectId))) { res.status(404).json({ error: "Unknown project" }); return; }
      const list = projectSuggestionsFor(store, projectId).filter((s) => status.includes(s.status) && (!kinds || kinds.includes(s.kind)));
      res.json({ suggestions: list });
      return;
    }
    res.json({ suggestions: store.suggestions({ projectId: null, kind: kinds, status }) });
  });

  app.post("/api/performance/suggestions/:id/:action", (req, res) => {
    const action = req.params.action;
    if (action !== "accept" && action !== "dismiss" && action !== "reopen") { res.status(404).json({ error: "Unknown action" }); return; }
    try {
      if (action === "accept") {
        // Snapshot the cited ad's KPIs so the outcome can be measured against them later.
        const s = store.suggestions().find((x) => x.id === req.params.id);
        const at = new Date().toISOString();
        const cited = s?.exampleAdIds[0] ? store.scores().find((sc) => sc.adId === s.exampleAdIds[0]) : undefined;
        store.setSuggestionStatus(req.params.id, "accepted", { at, snapshot: snapshotFor(cited, at) });
        evaluateOutcomes(store, at);
      } else store.setSuggestionStatus(req.params.id, action === "dismiss" ? "dismissed" : "open");
      res.json({ ok: true });
    } catch (err) { res.status(404).json({ error: err instanceof Error ? err.message : String(err) }); }
  });

  /** KB-driven briefings: one LLM call writes `count` briefing files into data/briefings/. */
  app.get("/api/performance/briefings", (_req, res) => { res.json({ briefings: listKbBriefings() }); });
  app.post("/api/performance/scripts", asyncHandler(async (req, res) => {
    if (!llmConfigured()) { res.status(400).json({ error: "Configure an LLM key to generate scripts." }); return; }
    const scores = store.scores().filter((score) => score.isWinner).sort((a, b) => b.percentile - a.percentile);
    if (!scores.length) { res.status(400).json({ error: "No winning ads are available yet. Sync performance data first." }); return; }
    const teardowns = new Map(store.teardowns().map((t) => [t.adId, t]));
    const winners = scores.flatMap((score) => {
      const teardown = teardowns.get(score.adId);
      const ad = store.ad(score.adId);
      if (!ad || teardown?.status !== "done" || !teardown.structure?.hookText) return [];
      return [{ id: ad.id, name: ad.name, platform: ad.platform, score: score.score, percentile: score.percentile,
        hookRate: score.hookRate, holdRate: score.holdRate, ctr: score.ctr,
        structure: teardown.structure, visual: teardown.visual }];
    }).slice(0, 8);
    if (!winners.length) { res.status(400).json({ error: "No winning ads have an analysed script yet. Open a winning ad and run its teardown. Link a Studio project or provide a transcript if needed." }); return; }
    try {
      const context = typeof req.body?.context === "string" ? req.body.context.trim().slice(0, 1000) : "";
      const result = await suggestPerformanceScripts(winners, context);
      const ids = new Set(winners.map((winner) => winner.id));
      const scripts = result.scripts.filter((script) => script.sourceAdIds.every((id) => ids.has(id)));
      if (!scripts.length) throw new Error("The generated scripts did not reference the supplied winners. Please try again.");
      res.json({ scripts, sources: winners.map(({ id, name }) => ({ id, name })) });
    } catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : String(err) }); }
  }));
  app.post("/api/performance/briefings", asyncHandler(async (req, res) => {
    if (!llmConfigured()) { res.status(400).json({ error: "No LLM key configured (ANTHROPIC_API_KEY or OPENROUTER_API_KEY)" }); return; }
    const count = Math.max(1, Math.min(10, Number(req.body?.count) || 3));
    const context = typeof req.body?.context === "string" && req.body.context.trim() ? req.body.context.trim().slice(0, 1000) : undefined;
    try {
      const out = await generateAndSaveBriefings(count, context);
      res.json({ generated: out.map(({ file, briefing }) => ({ file: path.relative(REPO_ROOT, file).replace(/\\/g, "/"), id: briefing.id, angle: briefing.angle, hookConcepts: briefing.hookConcepts, usedPatternIds: briefing.usedPatternIds })) });
    } catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : String(err) }); }
  }));

  app.post("/api/performance/suggestions/refresh", (_req, res) => { res.json(refreshSuggestions(store)); });

  app.get("/api/performance/ads/:id/teardown", (req, res) => {
    const t = store.teardown(req.params.id);
    if (!t) { res.status(404).json({ error: "No teardown yet" }); return; }
    res.json(t);
  });

  app.post("/api/performance/teardowns/run", asyncHandler(async (req, res) => {
    if (!llmConfigured()) { res.status(400).json({ error: "No LLM key configured (ANTHROPIC_API_KEY or OPENROUTER_API_KEY)" }); return; }
    if (teardownCurrent) { res.status(409).json({ error: "Teardowns are already running" }); return; }
    const adIds = Array.isArray(req.body?.adIds) ? req.body.adIds.filter((x: unknown) => typeof x === "string") : undefined;
    try { res.json(await runTeardown(adIds)); }
    catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : String(err) }); }
  }));

  app.get("/api/performance/projects", (_req, res) => { res.json(store.projectSummaries()); });

  /** A German Agent brief from the ad, its diagnosis and its teardown; ?fix= picks the task (default: the diagnosis' own fix). */
  app.get("/api/performance/ads/:id/brief", (req, res) => {
    const ad = store.ad(req.params.id);
    const scores = store.scores();
    const score = scores.find((s) => s.adId === req.params.id);
    if (!ad || !score) { res.status(404).json({ error: "Ad not found" }); return; }
    const fix = typeof req.query.fix === "string" && (FIXES as string[]).includes(req.query.fix) ? (req.query.fix as DiagnosisFix) : undefined;
    const diagnosis = diagnoseAll(scores, store.ads()).get(ad.id);
    if (!diagnosis) { res.status(404).json({ error: "This ad has no diagnosis yet" }); return; }
    res.json({ brief: briefFromAd({ ad, score, diagnosis, teardown: store.teardown(ad.id), fix }) });
  });

  app.get("/api/performance/ads/:id/series", (req, res) => {
    const ad = store.ad(req.params.id);
    if (!ad) { res.status(404).json({ error: "Ad not found" }); return; }
    res.json({ ad, series: store.dailySeries(ad.id, 30) });
  });

  app.post("/api/performance/sync", asyncHandler(async (_req, res) => {
    if (current) { res.status(409).json({ error: "A sync is already running" }); return; }
    try { res.json(await runSync()); }
    catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : String(err) }); }
  }));

  app.post("/api/performance/settings", (req, res) => {
    if (typeof req.body?.nightlyEnabled === "boolean") store.setSetting("nightlyEnabled", req.body.nightlyEnabled ? "1" : "0");
    if (typeof req.body?.teardownAuto === "boolean") store.setSetting("teardownAuto", req.body.teardownAuto ? "1" : "0");
    if (typeof req.body?.teardownMaxPerRun === "number" && req.body.teardownMaxPerRun >= 0 && req.body.teardownMaxPerRun <= 500) store.setSetting("teardownMaxPerRun", String(Math.round(req.body.teardownMaxPerRun)));
    res.json({
      ok: true, nightlyEnabled: store.setting("nightlyEnabled", "1") === "1",
      teardownAuto: store.setting("teardownAuto", "1") === "1", teardownMaxPerRun: numberSetting(store, "teardownMaxPerRun", 10),
    });
  });

  app.post("/api/performance/ads/:id/link", (req, res) => {
    const projectId = typeof req.body?.projectId === "string" && req.body.projectId.trim() ? req.body.projectId.trim() : null;
    if (projectId && (!PROJECT_ID.test(projectId) || !fs.existsSync(path.join(ADS_DIR, projectId)))) { res.status(400).json({ error: "Unknown project" }); return; }
    try {
      // Manual links (and unlinks) are recorded as such, so the next sync's name matching does not undo them.
      // Re-saving the same project without a variantKey keeps the variant that is already linked.
      const current = store.adLink(req.params.id);
      const variantKey = typeof req.body?.variantKey === "string" ? req.body.variantKey
        : req.body?.variantKey === undefined && projectId !== null && current?.projectId === projectId ? current?.variantKey ?? null
        : null;
      store.setManualLink(req.params.id, projectId, variantKey);
      res.json({ ok: true, ad: store.ad(req.params.id) });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  /** The ad's video from whichever connected business can read it. */
  const metaVideo: MetaVideoLookup = async (adId) => {
    const ad = store.ad(adId);
    if (!ad || ad.platform !== "meta") throw Object.assign(new Error("Ad not found"), { status: 404 });
    const adapters = metaAdapters(store);
    if (!adapters.length) throw Object.assign(new Error("Connect Meta on the Performance page first"), { status: 409 });
    let failure: unknown;
    for (const adapter of adapters) {
      try {
        const url = await adapter.fetchCreativeVideoUrl(adId);
        if (url) return { name: ad.name, url };
      } catch (err) { failure = err; }
    }
    if (failure) throw Object.assign(new Error(failure instanceof Error ? failure.message : String(failure)), { status: 424 });
    return { name: ad.name, url: null };
  };

  const analyse = async (adIds: string[]) => {
    while (teardownCurrent) await teardownCurrent.catch(() => {});
    return runTeardown(adIds);
  };
  return { metaVideo, analyse, onSynced: (listener) => { syncedListeners.push(listener); }, close: () => { nightly.stop(); store.close(); } };
}
