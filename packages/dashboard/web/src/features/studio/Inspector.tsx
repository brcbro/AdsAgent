import { useRef } from "react";
import { Tabs } from "radix-ui";
import { Captions, Film, Lock, Music, ScrollText, SlidersHorizontal, Type, UserRound } from "lucide-react";
import { cn } from "@/lib/format";
import { usePref } from "@/lib/prefs";
import { useMediaQuery } from "@/lib/hooks";
import { useStudio } from "./studio-context";
import { ScriptPanel } from "./panels/ScriptPanel";
import { PresenterPanel } from "./panels/PresenterPanel";
import { AudioPanel } from "./panels/AudioPanel";
import { CaptionsPanel } from "./panels/CaptionsPanel";
import { BrollPanel } from "./panels/BrollPanel";
import { OverlaysPanel } from "./panels/OverlaysPanel";
import { SettingsPanel } from "./panels/SettingsPanel";

/** The tools in the order a video is made. */
const TOOLS = [
  { id: "script", label: "Script", icon: ScrollText, Panel: ScriptPanel },
  { id: "presenter", label: "Presenter", icon: UserRound, Panel: PresenterPanel },
  { id: "broll", label: "B-roll", icon: Film, Panel: BrollPanel },
  { id: "captions", label: "Captions", icon: Captions, Panel: CaptionsPanel },
  { id: "overlays", label: "Text & logo", icon: Type, Panel: OverlaysPanel },
  { id: "audio", label: "Music", icon: Music, Panel: AudioPanel },
  { id: "settings", label: "More", icon: SlidersHorizontal, Panel: SettingsPanel },
];

const MIN_W = 320;
const MAX_W = 520;

/** Tool buttons with their names, and the panel of the chosen one. Beside the video on a computer, below it on a phone. */
export function Inspector() {
  const { project, draft, inspectorTab, setInspectorTab } = useStudio();
  const [width, setWidth] = usePref("inspectorWidth");
  const wide = useMediaQuery("(min-width: 1024px)");
  const dragStart = useRef<{ x: number; w: number } | null>(null);
  const clamp = (w: number) => Math.min(MAX_W, Math.max(MIN_W, w));
  // An imported ad has no script to voice and no presenter to choose: its first tool is the video itself.
  const tools = project.imported
    ? TOOLS.filter((t) => t.id !== "presenter").map((t) => (t.id === "script" ? { ...t, label: "Video", icon: Film } : t))
    : TOOLS;

  return (
    <Tabs.Root value={inspectorTab} onValueChange={setInspectorTab} orientation={wide ? "vertical" : "horizontal"}
      className="flex shrink-0 flex-col border-line bg-surface max-lg:border-t lg:min-h-0 lg:flex-row lg:border-r">
      <Tabs.List aria-label="Tools" className="flex shrink-0 gap-1 overflow-x-auto border-line p-1.5 max-lg:sticky max-lg:top-0 max-lg:z-20 max-lg:border-b max-lg:bg-surface lg:w-[88px] lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto lg:border-r">
        {tools.map(({ id, label, icon: Icon }) => (
          <Tabs.Trigger
            key={id}
            value={id}
            className={cn(
              "flex shrink-0 flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-xs font-medium whitespace-nowrap text-fg-muted transition-colors hover:bg-subtle hover:text-fg max-lg:min-w-16",
              "data-[state=active]:bg-accent-subtle data-[state=active]:text-accent",
            )}
          >
            <Icon className="size-5" aria-hidden />
            {label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <div className="@container relative flex min-w-0 flex-col lg:min-h-0" style={wide ? { width: clamp(width) } : undefined}>
        {draft.busy && (
          <div className="flex items-center gap-2 border-b border-line bg-accent-subtle px-4 py-2 text-xs text-accent">
            <Lock className="size-3.5" aria-hidden /> You can edit again when the video is finished.
          </div>
        )}
        {tools.map(({ id, Panel }) => (
          <Tabs.Content key={id} value={id} className="relative min-h-0 flex-1 overflow-y-auto focus-visible:outline-none">
            <fieldset disabled={draft.busy} className="min-w-0 disabled:opacity-70"><Panel /></fieldset>
          </Tabs.Content>
        ))}
        {wide && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize tool panel"
            aria-valuemin={MIN_W}
            aria-valuemax={MAX_W}
            aria-valuenow={clamp(width)}
            tabIndex={0}
            className="group absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize focus-visible:outline-none"
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); dragStart.current = { x: e.clientX, w: clamp(width) }; }}
            onPointerMove={(e) => { if (dragStart.current) setWidth(clamp(dragStart.current.w + e.clientX - dragStart.current.x)); }}
            onPointerUp={() => { dragStart.current = null; }}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") setWidth(clamp(width + 20));
              if (e.key === "ArrowLeft") setWidth(clamp(width - 20));
            }}
          >
            <div className="mx-auto h-full w-0.5 bg-transparent transition-colors group-hover:bg-accent/50 group-focus-visible:bg-accent" />
          </div>
        )}
      </div>
    </Tabs.Root>
  );
}
