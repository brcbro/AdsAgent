import type express from "express";
import { BriefStore, buildTeam, cleanName, listProjects, loadMetadata, nameFromLogin, type Team } from "@ai-ads/pipeline";
import { AgentStore } from "../../pipeline/src/agent-store.js";

/*
 * Who is asking. On a hosted dashboard the login in front of the site names the person in a header (Cloudflare Access by
 * default; TEAM_USER_HEADER for another one). Without a login it is the name the person entered in the browser. This is
 * for showing who did what. It is not access control: everyone who can open the dashboard sees and can change everything.
 */
const LOGIN_HEADER = (process.env.TEAM_USER_HEADER || "cf-access-authenticated-user-email").toLowerCase();
const NAME_HEADER = "x-team-user";

/** The signed-in person, or undefined when there is no login in front of this dashboard. */
export function loginName(req: express.Request): string | undefined {
  return nameFromLogin(req.get(LOGIN_HEADER));
}

/** The person behind this request, or undefined when nobody gave a name. */
export function personOf(req: express.Request): string | undefined {
  const login = loginName(req);
  if (login) return login;
  // Encoded by the browser: header values can't hold "ü".
  try { return cleanName(decodeURIComponent(req.get(NAME_HEADER) ?? "")); } catch { return undefined; }
}

/** Edit stamp for a project's metadata; empty for an unnamed person, so an earlier stamp stays. */
export function editedBy(req: express.Request): { lastEdit?: { by: string; at: string } } {
  const by = personOf(req);
  return by ? { lastEdit: { by, at: new Date().toISOString() } } : {};
}

export function registerTeamRoutes(app: express.Express): { close: () => void } {
  const agent = new AgentStore();
  const briefs = new BriefStore();

  /** `login`: the name from the sign-in, which can't be changed here; null when people enter their own. */
  app.get("/api/team/me", (req, res) => { res.json({ login: loginName(req) ?? null }); });

  app.get("/api/team", (_req, res) => {
    const team: Team = buildTeam({
      projects: listProjects().map((id) => loadMetadata(id)).filter((p) => p !== null),
      chats: agent.sessionSummaries(), jobs: agent.jobs({ limit: 500 }), briefs: briefs.list(),
    });
    res.json(team);
  });

  return { close: () => { agent.close(); briefs.close(); } };
}
