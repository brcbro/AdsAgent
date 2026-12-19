import { QueryClient, keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { isBusy } from "./format";

/*
 * One polling service for the whole app. Render status drives everything else: while something
 * renders, projects and the current project refresh quickly; when idle they refresh slowly.
 * Failed polls retry with exponential back-off and surface as the "connection lost" banner.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 15_000),
      refetchOnWindowFocus: true,
      staleTime: 2_000,
    },
  },
});

export const keys = {
  projects: ["projects"] as const,
  team: ["team"] as const,
  project: (id: string) => ["project", id] as const,
  renderStatus: ["render-status"] as const,
  presets: ["presets"] as const,
  music: ["music"] as const,
  broll: ["broll"] as const,
  brand: ["brand"] as const,
  brollIngest: ["broll-ingest"] as const,
  config: ["studio-config"] as const,
  avatars: (p: object) => ["avatars", p] as const,
  versions: (id: string) => ["versions", id] as const,
  shortlist: ["avatar-shortlist"] as const,
  motionPresets: ["motion-presets"] as const,
  agent: ["agent-state"] as const,
  agentSession: (id: string) => ["agent-session", id] as const,
  agentArchived: ["agent-archived"] as const,
  agentWorker: ["agent-worker"] as const,
  agentSearch: (q: string) => ["agent-search", q] as const,
  autopilot: ["autopilot"] as const,
  performance: ["performance"] as const,
  projectPerformance: ["project-performance"] as const,
  patterns: ["patterns"] as const,
  suggestions: (p: object) => ["suggestions", p] as const,
  kbBriefings: ["kb-briefings"] as const,
  teardown: (id: string) => ["teardown", id] as const,
  adSeries: (id: string) => ["ad-series", id] as const,
};

export function useRenderStatus() {
  return useQuery({
    queryKey: keys.renderStatus,
    queryFn: api.renderStatus,
    refetchInterval: (q) => (q.state.status === "error" ? 8_000 : q.state.data?.rendering ? 2_500 : 5_000),
    retry: 1,
  });
}

export function useProjects() {
  const rendering = useRenderStatus().data?.rendering;
  return useQuery({ queryKey: keys.projects, queryFn: api.projects, refetchInterval: rendering ? 4_000 : 20_000 });
}

/** Everyone's names and recent activity. */
export const useTeam = () => useQuery({ queryKey: keys.team, queryFn: api.team, refetchInterval: 20_000 });

export function useProject(id: string | undefined) {
  return useQuery({
    queryKey: keys.project(id ?? ""),
    queryFn: () => api.project(id!),
    enabled: !!id,
    refetchInterval: (q) => (isBusy(q.state.data?.status) ? 2_500 : false),
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2,
  });
}

const STATIC = { staleTime: 5 * 60_000, refetchOnWindowFocus: false } as const;
export const usePresets = () => useQuery({ queryKey: keys.presets, queryFn: api.presets, ...STATIC });
export const useMusic = () => useQuery({ queryKey: keys.music, queryFn: api.music, ...STATIC });
export const useBrand = () => useQuery({ queryKey: keys.brand, queryFn: api.brand, ...STATIC });
export const useBroll = () => useQuery({ queryKey: keys.broll, queryFn: api.broll, ...STATIC });
/** Classifier status; polls fast while a run is active (and refreshes the catalog as clips land), slowly otherwise. */
export const useBrollIngest = (enabled = true) => useQuery({
  queryKey: keys.brollIngest, queryFn: api.brollIngest, enabled, staleTime: 1_000,
  refetchInterval: (q) => (q.state.data?.running ? 2_000 : 15_000),
});
export const useStudioConfig = () => useQuery({ queryKey: keys.config, queryFn: api.studioConfig, ...STATIC });

export const useShortlist = () => useQuery({ queryKey: keys.shortlist, queryFn: api.shortlist, staleTime: 10_000 });
export const useMotionPresets = () => useQuery({ queryKey: keys.motionPresets, queryFn: api.motionPresets, ...STATIC });

export function useAvatars(params: { page: number; q?: string; portrait?: boolean; gender?: string; ownership?: "public" | "private"; all?: boolean; avatarV?: boolean }, enabled = true) {
  return useQuery({
    queryKey: keys.avatars(params),
    queryFn: () => api.avatars(params),
    enabled,
    placeholderData: keepPreviousData,
    ...STATIC,
  });
}

/** The avatar's own voice (shared by all its looks), picked automatically with the avatar. */
export function useAvatarVoice(avatarId: string | undefined) {
  return useQuery({
    queryKey: ["avatar-voice", avatarId] as const,
    queryFn: () => api.avatarVoice(avatarId!),
    enabled: !!avatarId,
    ...STATIC,
  });
}

/** HeyGen voices: your own ("private") or the HeyGen library ("public", German). */
export function useHeygenVoices(type: "public" | "private", enabled = true) {
  return useQuery({
    queryKey: ["heygen-voices", type] as const,
    queryFn: () => api.heygenVoices({ type, language: type === "public" ? "German" : undefined }),
    enabled,
    ...STATIC,
  });
}

export function useVersions(id: string, enabled = true) {
  return useQuery({ queryKey: keys.versions(id), queryFn: () => api.versions(id), enabled, staleTime: 0 });
}

/** The brief-to-results loop. Quick while something is being written or made, slow otherwise. */
export function useAutopilot() {
  return useQuery({
    queryKey: keys.autopilot, queryFn: api.autopilot,
    refetchInterval: (q) => {
      const s = q.state.data;
      return s?.writing || s?.briefs.some((b) => b.videos.some((v) => v.state === "waiting" || v.state === "making")) ? 4_000 : 30_000;
    },
  });
}

/** Chat list and queue. Polls quickly only while a job is queued or running somewhere. */
export function useAgentState() {
  return useQuery({
    queryKey: keys.agent, queryFn: api.agentState,
    refetchInterval: (q) => (q.state.data?.jobs.some((j) => j.status === "queued" || j.status === "running") ? 3_000 : 10_000),
  });
}
/** One chat's full message history; `busy` means a job in this chat is still producing. */
export function useAgentSession(id: string | undefined, busy: boolean) {
  return useQuery({
    queryKey: keys.agentSession(id ?? ""), queryFn: () => api.agentSession(id!), enabled: !!id,
    refetchInterval: busy ? 2_500 : 10_000,
    retry: (count, err) => (err as { status?: number }).status !== 404 && count < 2,
  });
}
export const useArchivedSessions = (enabled: boolean) => useQuery({ queryKey: keys.agentArchived, queryFn: api.archivedSessions, enabled, staleTime: 0 });
export const useWorkerInfo = (enabled: boolean) => useQuery({ queryKey: keys.agentWorker, queryFn: () => api.workerInfo(120), enabled, refetchInterval: enabled ? 4_000 : false });
export const useSessionSearch = (q: string) => useQuery({ queryKey: keys.agentSearch(q), queryFn: () => api.searchSessions(q), enabled: q.trim().length > 0, staleTime: 15_000, placeholderData: keepPreviousData });

export const usePerformance = () => useQuery({ queryKey: keys.performance, queryFn: api.performance, staleTime: 10_000 });
export const useAdSeries = (id: string | undefined) =>
  useQuery({ queryKey: keys.adSeries(id ?? ""), queryFn: () => api.adSeries(id!), enabled: !!id, ...STATIC });
export const useProjectPerformance = () => useQuery({ queryKey: keys.projectPerformance, queryFn: api.projectPerformance, staleTime: 60_000, refetchOnWindowFocus: false });
export const usePatterns = () => useQuery({ queryKey: keys.patterns, queryFn: api.patterns, staleTime: 30_000 });
export const useTeardown = (id: string | undefined) =>
  useQuery({ queryKey: keys.teardown(id ?? ""), queryFn: () => api.teardown(id!), enabled: !!id, staleTime: 0, retry: false });
export const useSuggestions = (params: Parameters<typeof api.suggestions>[0] = {}, enabled = true) =>
  useQuery({ queryKey: keys.suggestions(params), queryFn: () => api.suggestions(params), enabled, staleTime: 30_000 });
export const useKbBriefings = (enabled = true) => useQuery({ queryKey: keys.kbBriefings, queryFn: api.kbBriefings, enabled, staleTime: 30_000 });
