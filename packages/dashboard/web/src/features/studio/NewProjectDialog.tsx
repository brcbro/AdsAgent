import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileText, Film, Sparkles, Upload, UserRound } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { titleFromScript } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { keys, usePresets } from "@/lib/queries";
import type { AspectRatio, Project, VideoFormat } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ImportVideoForm } from "./ImportVideoForm";
import { ASPECT_OPTIONS } from "./aspects";
import { Hint, Input, Label, Segmented, Select, Textarea } from "@/components/ui/primitives";

const SAMPLE_SCRIPT = "Trading ohne System ist wie Fahren ohne Lenkrad — irgendwann crasht es. In unserem Training lernst du Schritt für Schritt, wie echte Profis denken und handeln. Klare Regeln, Risikomanagement, diszipliniertes Handeln. Kein Hype — nur Methodik, die funktioniert. Melde dich an und starte heute mit Struktur statt Bauchgefühl.";

type Start = "blank" | "sample";

export function NewProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const presets = usePresets().data ?? [];
  const [prefs] = usePrefs();
  const [name, setName] = useState("");
  const [aspect, setAspect] = useState<AspectRatio>(prefs.defaultAspectRatio);
  const [start, setStart] = useState<Start>("blank");
  const [presetId, setPresetId] = useState(prefs.defaultPresetId);
  const [format, setFormat] = useState<VideoFormat>("avatar_broll");
  const [concept, setConcept] = useState("");
  const [creating, setCreating] = useState(false);
  const [source, setSource] = useState<"script" | "video">("script");

  useEffect(() => {
    if (!open) return;
    setName("");
    setAspect(prefs.defaultAspectRatio);
    setPresetId(prefs.defaultPresetId);
    setStart("blank");
    setFormat("avatar_broll");
    setConcept("");
    setSource("script");
  }, [open, prefs.defaultAspectRatio, prefs.defaultPresetId]);

  function opened(project: Project) {
    client.setQueryData<Project[]>(keys.projects, (list) => [project, ...(list ?? [])]);
    client.setQueryData(keys.project(project.id), project);
    onOpenChange(false);
    navigate(`/studio/${project.id}`);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    const script = start === "sample" ? SAMPLE_SCRIPT : "";
    const preset = presets.find((p) => p.id === presetId);
    try {
      const project = await api.createProject({
        id: `video_${Date.now()}`,
        title: name.trim() || (script ? titleFromScript(script) : `Untitled video · ${new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" })}`),
        scriptDe: script,
        aspectRatio: aspect,
        captions: { presetId, fontSize: preset?.fontSize ?? 32, bottomPercent: preset?.bottomPercent },
        videoFormat: format,
        ...(concept.trim() ? { creativeStrategy: { concept: concept.trim() } } : {}),
      });
      opened(project);
    } catch (err) {
      toast.error("Couldn't create the project", { description: errorMessage(err) });
    } finally {
      setCreating(false);
    }
  }

  return (
    <Dialog
      open={open}
      // An upload in progress is not thrown away by a stray click outside.
      onOpenChange={(o) => { if (o || !creating) onOpenChange(o); }}
      title="New video"
      description={source === "script" ? "Set the basics — everything can be changed later." : "Edit an ad or clip you already have."}
      size="sm"
      footer={<>
        <Button variant="secondary" disabled={creating} onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant="primary" type="submit" form="new-project" loading={creating}>{source === "script" ? "Create video" : "Import video"}</Button>
      </>}
    >
      <Segmented<"script" | "video">
        label="Start from"
        className="mb-5 w-full"
        value={source}
        disabled={creating}
        onChange={setSource}
        options={[
          { value: "script", label: <><FileText /> A script</> },
          { value: "video", label: <><Upload /> A finished video</> },
        ]}
      />
      {source === "video" ? <ImportVideoForm id="new-project" onBusy={setCreating} onDone={opened} /> : <form id="new-project" onSubmit={create} className="space-y-5">
        <div>
          <Label htmlFor="np-name" hint="Optional">Name</Label>
          <Input id="np-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Trading FOMO — Hook A" maxLength={120} />
          <Hint>Leave empty to name it after the first words of the script.</Hint>
        </div>
        <div>
          <Label>Format</Label>
          <Segmented<AspectRatio>
            label="Format"
            className="w-full"
            value={aspect}
            onChange={setAspect}
            options={ASPECT_OPTIONS}
          />
        </div>
        <div>
          <Label>Video type</Label>
          <Segmented<VideoFormat>
            label="Video type"
            className="w-full"
            value={format}
            onChange={setFormat}
            options={[
              { value: "avatar_broll", label: <><UserRound /> Avatar + B-roll</> },
              { value: "broll_voiceover", label: <><Film /> B-roll + voiceover</> },
            ]}
          />
        </div>
        <div>
          <Label htmlFor="np-concept" hint="Optional">Creative strategy</Label>
          <Textarea id="np-concept" rows={2} value={concept} maxLength={2000} onChange={(e) => setConcept(e.target.value)}
            placeholder="The idea behind the video — B-roll is matched to it. Add client, audience and tone later in the Script tab." />
        </div>
        <div>
          <Label>Start with</Label>
          <Segmented<Start>
            label="Start with"
            className="w-full"
            value={start}
            onChange={setStart}
            options={[
              { value: "blank", label: <><FileText /> Blank script</> },
              { value: "sample", label: <><Sparkles /> Sample script</> },
            ]}
          />
        </div>
        <div>
          <Label htmlFor="np-preset">Caption style</Label>
          <Select id="np-preset" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
            {presets.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.mode === "word" ? "word by word" : "phrase"}</option>)}
          </Select>
        </div>
      </form>}
    </Dialog>
  );
}
