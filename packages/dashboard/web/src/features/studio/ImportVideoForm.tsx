import { useRef, useState, type FormEvent } from "react";
import { Film, Upload } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import type { Project } from "@/lib/types";
import { Hint, Input, Label, ProgressBar } from "@/components/ui/primitives";

/** Bring in a finished ad or creator clip as an editable project. */
export function ImportVideoForm({ id, onBusy, onDone }: { id: string; onBusy: (busy: boolean) => void; onDone: (project: Project) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) { setError("Choose a video first."); return; }
    setError("");
    setProgress(0);
    onBusy(true);
    try {
      onDone(await api.importVideo(file, title.trim(), setProgress));
    } catch (err) { setError(errorMessage(err)); } finally { setProgress(null); onBusy(false); }
  }

  return (
    <form id={id} onSubmit={submit} className="space-y-4">
      <input ref={input} type="file" accept="video/*,.mp4,.mov,.webm,.m4v" className="sr-only" aria-label="Video file"
        onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(""); }} />
      <button type="button" disabled={progress !== null} onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) { setFile(f); setError(""); } }}
        className="flex w-full flex-col items-center gap-1.5 rounded-lg border border-dashed border-line-strong bg-bg px-4 py-8 text-center hover:border-accent">
        {file ? <Film className="size-5 text-accent" aria-hidden /> : <Upload className="size-5 text-fg-muted" aria-hidden />}
        <span className="max-w-full truncate text-sm font-medium text-fg">{file ? file.name : "Choose a video, or drop it here"}</span>
        <span className="text-xs text-fg-muted">{file ? `${(file.size / 1e6).toFixed(1)} MB · click to change` : "MP4, MOV or WebM, up to 10 minutes"}</span>
      </button>
      <div>
        <Label htmlFor="import-title" hint="Optional">Name</Label>
        <Input id="import-title" value={title} maxLength={120} placeholder={file?.name.replace(/\.[^.]+$/, "")} onChange={(e) => setTitle(e.target.value)} />
      </div>
      {progress !== null && (
        <div role="status" className="space-y-1.5">
          <ProgressBar value={progress * 100} indeterminate={progress >= 1} />
          <p className="text-xs text-fg-muted">{progress < 1 ? "Uploading…" : "Preparing the video and finding its cuts. This can take a minute."}</p>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <Hint>The format follows the video, and its own cuts are found for you. No credits are used.</Hint>
    </form>
  );
}
