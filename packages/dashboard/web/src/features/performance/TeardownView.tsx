import { useState } from "react";
import { relativeTime } from "@/lib/format";
import type { Teardown } from "@/lib/types";
import { Badge } from "@/components/ui/primitives";

/** What the ad says and how it is built, from its transcript or project script. */
export function TeardownView({ t }: { t: Teardown }) {
  const s = t.structure!;
  const [showTranscript, setShowTranscript] = useState(false);
  const tags: Array<[string, string]> = [
    ["Hook", s.hookType], ["Angle", s.angle], ["Persona", s.persona], ["Trigger", s.emotionalTrigger], ["Claim", s.claimStructure], ["CTA", s.ctaStyle],
    ["Address", s.addressForm], ["Numbers", s.usesNumbers ? "yes" : "no"], ["Visuals", t.visual.visualStyle],
    ...(t.visual.cutsPer10s !== undefined ? [["Cuts/10s", String(t.visual.cutsPer10s)] as [string, string]] : []),
    ["Music", t.visual.musicEnergy], ...(t.visual.durationS !== undefined ? [["Length", `${t.visual.durationS}s`] as [string, string]] : []),
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {tags.map(([k, v]) => <Badge key={k} tone="neutral" className="h-auto py-0.5"><span className="text-fg-muted">{k}</span> {v}</Badge>)}
      </div>
      <dl className="space-y-1 rounded-lg border border-line bg-subtle p-3 text-sm">
        <div><dt className="inline text-xs font-semibold text-fg-muted uppercase">Hook </dt><dd className="inline text-fg">„{s.hookText}“</dd></div>
        <div><dt className="inline text-xs font-semibold text-fg-muted uppercase">CTA </dt><dd className="inline text-fg">„{s.ctaText}“</dd></div>
        {s.hookNote && <div className="text-xs text-fg-secondary italic">{s.hookNote}</div>}
      </dl>
      <div className="flex items-center justify-between text-xs text-fg-muted">
        <span>{t.source === "own" ? "From the project script" : t.source === "competitor" ? "Competitor file" : "From transcript"}{t.model ? ` · ${t.model}` : ""} · {relativeTime(t.updatedAt)}</span>
        {t.transcriptDe && <button type="button" className="text-accent hover:underline" onClick={() => setShowTranscript((v) => !v)}>{showTranscript ? "Hide transcript" : "Show transcript"}</button>}
      </div>
      {showTranscript && t.transcriptDe && <p className="max-h-40 overflow-auto rounded-lg border border-line p-3 text-sm whitespace-pre-wrap text-fg-secondary">{t.transcriptDe}</p>}
    </div>
  );
}
