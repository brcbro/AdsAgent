import { toast } from "sonner";
import { Copy } from "lucide-react";
import { dateTime, PROJECT_STATUS } from "@/lib/format";
import { copyText } from "@/lib/hooks";
import { Disclosure, Hint, Input, KeyValue, Label, RangeField, Section, SwitchRow } from "@/components/ui/primitives";
import { useStudio } from "../studio-context";
import { Link } from "react-router";
import { useProjectPerformance, useSuggestions } from "@/lib/queries";
import { SuggestionCard } from "../../performance/SuggestionCard";

function CopyValue({ value, label }: { value?: string; label: string }) {
  if (!value) return <>—</>;
  return (
    <button
      type="button"
      className="group inline-flex max-w-full items-center gap-1.5 text-right"
      onClick={async () => { if (await copyText(value)) toast.success(`${label} copied`); }}
      aria-label={`Copy ${label}`}
      title={value}
    >
      <span className="truncate font-mono text-xs">{value}</span>
      <Copy className="size-3.5 shrink-0 text-fg-muted group-hover:text-fg" />
    </button>
  );
}

export function SettingsPanel() {
  const { project, draft } = useStudio();
  const perf = useProjectPerformance().data?.[project.id];
  const suggestions = useSuggestions({ projectId: project.id }, !!perf).data?.suggestions ?? [];
  const d = draft.draft!;

  return (
    <>
      <Section title="Download">
        <div>
          <Label htmlFor="concept-name" hint="Optional">File name</Label>
          <Input id="concept-name" value={d.conceptName ?? ""} placeholder={project.exportName ?? "Uses the title"} maxLength={80}
            onChange={(e) => draft.update({ conceptName: e.target.value || undefined })} />
          <Hint>Hook tests get a number added: Concept1_H1.mp4, Concept1_H2.mp4 …</Hint>
        </div>
        <RangeField
          label="Video speed"
          value={d.outputSpeed ?? 1}
          onChange={(v) => draft.update({ outputSpeed: Math.round(v * 100) / 100 })}
          min={0.5}
          max={2}
          step={0.05}
          unit="×"
          defaultValue={1}
          hint="Makes the whole finished video faster or slower, voice included."
        />
      </Section>

      <Disclosure title="Picture finishing" hint="Film grain and matching colours">
        <RangeField label="Film grain" value={d.finish?.grain ?? 0} onChange={(v) => draft.update({ finish: { ...d.finish, grain: Math.round(v) } })} min={0} max={20} step={1} defaultValue={0}
          hint="0 is off. 4–8 looks like a natural camera." />
        <SwitchRow title="Match presenter colours to the B-roll" description="So the change between them is less visible"
          checked={d.finish?.matchColor === true} onCheckedChange={(v) => draft.update({ finish: { ...d.finish, matchColor: v } })} />
      </Disclosure>

      <Section title="Ad results"
        description={perf ? "The last 30 days of the ads made from this video." : "No ad is linked to this video yet. Link one on the Performance page."}
        actions={<Link to="/performance" className="text-xs font-medium text-accent hover:underline">Open Performance</Link>}>
        {perf && (
          <KeyValue items={[
            { label: "Linked ads", value: `${perf.ads}${perf.winners ? ` · ${perf.winners} winner${perf.winners === 1 ? "" : "s"}` : ""}${perf.fatigued ? ` · ${perf.fatigued} fatigued` : ""}` },
            { label: "Spend", value: `€${perf.spend.toLocaleString(undefined, { maximumFractionDigits: 0 })}` },
            { label: "Impressions", value: perf.impressions.toLocaleString() },
            { label: "Best hook rate", value: perf.bestHookRate === undefined ? "—" : `${(perf.bestHookRate * 100).toFixed(1)}%` },
            { label: "Best CTR", value: perf.bestCtr === undefined ? "—" : `${(perf.bestCtr * 100).toFixed(2)}%` },
            ...(perf.bestVariantKey ? [{ label: "Best variant", value: <span className="font-mono text-xs">{perf.bestVariantKey}</span> }] : []),
          ]} />
        )}
        {!!suggestions.length && (
          <div className="space-y-2" data-testid="project-suggestions">
            {suggestions.map((s) => <SuggestionCard key={s.id} s={s} compact />)}
          </div>
        )}
      </Section>

      <Disclosure title="File details" hint="ID, location, dates" defaultOpen={!!project.error}>
        <KeyValue items={[
          { label: "Project ID", value: <CopyValue value={project.id} label="Project ID" /> },
          { label: "Status", value: PROJECT_STATUS[project.status]?.label ?? project.status },
          { label: "Output file", value: <CopyValue value={project.outputFile} label="Output path" /> },
          { label: "Created", value: dateTime(project.createdAt) },
          { label: "Last updated", value: dateTime(project.updatedAt) },
        ]} />
        {project.error && (
          <div className="rounded-lg border border-danger/20 bg-danger-subtle p-3">
            <div className="text-xs font-semibold text-danger">Last error</div>
            <pre className="mt-1 max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap text-fg-secondary">{project.error}</pre>
          </div>
        )}
      </Disclosure>
    </>
  );
}
