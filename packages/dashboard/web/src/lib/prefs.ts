import { useCallback, useSyncExternalStore } from "react";
import type { AspectRatio } from "./types";

/*
 * Per-browser preferences in localStorage. Every access is guarded: storage can be blocked or
 * missing (private windows), and the app must work with defaults when it is.
 */

export interface SavedAvatar { id: string; name: string; image?: string; gender?: string; ownership?: "public" | "private"; defaultVoiceId?: string }
export interface SavedVoice { id: string; name: string; type: "public" | "private" }

export type ThemePref = "light" | "dark" | "system";

export interface Prefs {
  theme: ThemePref;
  defaultPresetId: string;
  defaultAspectRatio: AspectRatio;
  confirmSpend: boolean;
  skipLocalPreviewConfirm: boolean;
  sidebarCollapsed: boolean;
  inspectorWidth: number;
  favoritePresets: string[];
  favoriteAvatars: SavedAvatar[];
  recentAvatars: SavedAvatar[];
  agentSessionId: string | null;
  /** Composer settings follow the person between chats and reloads. Auto-produce is off by default: the script gate is a human checkpoint. */
  agentComposer: { productionMode: "local" | "heygen"; duration: "10" | "20" | "30" | "45"; auto: boolean; presenter: SavedAvatar | null; voice?: SavedVoice | null };
  /** Unsent brief per chat, so switching chats or reloading never loses typed text. */
  agentDrafts: Record<string, string>;
  /** Unsaved script edits per review job. */
  agentScriptEdits: Record<string, string>;
  /** Performance page: the "Make more winners" group is open. */
  perfMakeMoreOpen: boolean;
}

const DEFAULTS: Prefs = {
  // The studio is designed white-first; dark is opt-in.
  theme: "light",
  defaultPresetId: "meta-clean",
  defaultAspectRatio: "9:16",
  confirmSpend: true,
  skipLocalPreviewConfirm: false,
  sidebarCollapsed: false,
  inspectorWidth: 380,
  favoritePresets: [],
  favoriteAvatars: [],
  recentAvatars: [],
  agentSessionId: null,
  agentComposer: { productionMode: "heygen", duration: "20", auto: false, presenter: null, voice: null },
  agentDrafts: {},
  agentScriptEdits: {},
  perfMakeMoreOpen: true,
};

const KEY = "adFactory.prefs.v1";
const listeners = new Set<() => void>();
let cache: Prefs = load();

/** The stored prefs, or null when storage can't be read (then the in-memory copy is all there is). */
function readStored(): Prefs | null {
  try {
    const raw = localStorage.getItem(KEY);
    // Older single-key value from the previous dashboard.
    const legacySession = localStorage.getItem("agentSessionId");
    const parsed = raw ? (JSON.parse(raw) as Partial<Prefs>) : {};
    const prefs = { ...DEFAULTS, agentSessionId: legacySession, ...parsed };
    prefs.agentComposer = { ...DEFAULTS.agentComposer, ...(parsed.agentComposer ?? {}) };
    return prefs;
  } catch {
    return null;
  }
}

function load(): Prefs {
  return readStored() ?? { ...DEFAULTS };
}

/** Keep the current object for every key whose value didn't change, so subscribers and effects don't fire for nothing. */
function share(next: Prefs, prev: Prefs): Prefs {
  const out = { ...next } as Record<string, unknown>;
  for (const key of Object.keys(out)) {
    const a = out[key], b = (prev as unknown as Record<string, unknown>)[key];
    if (a !== b && typeof a === "object" && a !== null && JSON.stringify(a) === JSON.stringify(b)) out[key] = b;
  }
  return out as unknown as Prefs;
}

export function getPrefs(): Prefs {
  return cache;
}

/*
 * Writes start from what is in storage now, not from this tab's cache, so two open tabs don't
 * overwrite each other's keys (agentDrafts, agentScriptEdits…). Function patches see the fresh
 * values too, so per-chat/per-job records merge instead of replacing the other tab's entries.
 */
export function setPrefs(patch: Partial<Prefs> | ((prev: Prefs) => Partial<Prefs>)): void {
  const base = readStored() ?? cache;
  const next = share({ ...base, ...(typeof patch === "function" ? patch(base) : patch) }, cache);
  cache = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable: keep in memory */ }
  listeners.forEach((l) => l());
}

// Another tab changed the prefs: refresh this tab's copy.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== KEY) return;
    const stored = readStored();
    if (!stored) return;
    cache = share(stored, cache);
    listeners.forEach((l) => l());
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePrefs(): [Prefs, typeof setPrefs] {
  const prefs = useSyncExternalStore(subscribe, getPrefs, getPrefs);
  return [prefs, setPrefs];
}

export function usePref<K extends keyof Prefs>(key: K): [Prefs[K], (value: Prefs[K]) => void] {
  const value = useSyncExternalStore(subscribe, () => cache[key], () => cache[key]);
  const set = useCallback((v: Prefs[K]) => setPrefs({ [key]: v } as Partial<Prefs>), [key]);
  return [value, set];
}

/** Last ten saved versions of each project's script, newest first. */
const HISTORY_KEY = "adFactory.scriptHistory.v1";
type ScriptHistory = Record<string, Array<{ at: string; text: string }>>;

export function readScriptHistory(projectId: string): Array<{ at: string; text: string }> {
  try {
    return (JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "{}") as ScriptHistory)[projectId] ?? [];
  } catch {
    return [];
  }
}

export function pushScriptHistory(projectId: string, text: string): void {
  try {
    const all = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "{}") as ScriptHistory;
    const list = all[projectId] ?? [];
    if (list[0]?.text === text) return;
    all[projectId] = [{ at: new Date().toISOString(), text }, ...list].slice(0, 10);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(all));
  } catch { /* history is a convenience only */ }
}
