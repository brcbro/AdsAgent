import { useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { NAME_KEY, storedName } from "./name";

/*
 * Who is using this browser. A hosted dashboard knows from its login; otherwise people enter their name once and it goes
 * along with every request, so colleagues can see who made what. It is a name on the work, not a permission.
 */

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === null || e.key === NAME_KEY) changed(); });
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function setMyName(name: string): void {
  try { localStorage.setItem(NAME_KEY, name.trim().replace(/\s+/g, " ").slice(0, 80)); } catch { /* storage unavailable: asked again next time */ }
  changed();
}

/** Names that differ only in capitals are the same person (pipeline/src/team.ts). */
export const samePerson = (a: string | undefined, b: string | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** `ready`: the login has been asked for, so an empty name really is unknown. */
export function useMe(): { name: string; fromLogin: boolean; ready: boolean } {
  const typed = useSyncExternalStore(subscribe, storedName, storedName);
  const me = useQuery({ queryKey: ["team-me"], queryFn: api.teamMe, staleTime: Infinity, refetchOnWindowFocus: false });
  const login = me.data?.login;
  return { name: login ?? typed, fromLogin: !!login, ready: me.isSuccess };
}

/** The "Your name" field of an approval: filled in with the current person, fixed when a login names them. */
export function useReviewerName(): { by: string; setBy: (name: string) => void; fixed: boolean; remember: () => void } {
  const me = useMe();
  const [edited, setBy] = useState<string | null>(null);
  const by = me.fromLogin ? me.name : edited ?? me.name;
  // A name typed here becomes this browser's name only when there was none: approving for a colleague must not rename you.
  return { by, setBy, fixed: me.fromLogin, remember: () => { if (!me.name) setMyName(by); } };
}
