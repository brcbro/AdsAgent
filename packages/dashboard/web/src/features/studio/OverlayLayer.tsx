import { useRef, useState } from "react";
import { cn } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import type { AspectRatio } from "@/lib/types";
import { overlayFrame } from "../../../../../core/src/overlayModel";
import { OVERLAY_LABEL, isDrawable, overlayImageUrl, overlayOpacity, overlayOrder, type Brand, type Overlay } from "./overlays";

/**
 * The overlays at one moment, drawn with the same pictures as the export. While `editing`, they can be dragged into
 * place or moved with the arrow keys; they snap to the middle.
 */
export function OverlayLayer({ overlays, brand, aspect, timeMs, durationMs, editing, selected, onSelect, onMove }: {
  overlays: Overlay[]; brand: Brand | undefined; aspect: AspectRatio | undefined; timeMs: number; durationMs: number; editing: boolean;
  selected: string | null; onSelect: (id: string) => void; onMove: (id: string, at: { x: number; y: number }, gesture: string) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [snapped, setSnapped] = useState({ x: false, y: false });
  return (
    <div ref={area} className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg" data-testid="overlays">
      {overlayOrder(overlays).map((o) => {
        const opacity = overlayOpacity(o.timing, durationMs, timeMs);
        // Mounted a second early, so the picture is loaded when its time comes.
        const soon = overlayOpacity(o.timing, durationMs, timeMs + 1000) > 0;
        if ((!opacity && !soon) || !isDrawable(o, brand)) return null;
        return <Picture key={o.id} o={o} brand={brand} aspect={aspect} opacity={opacity} editing={editing && opacity > 0} selected={editing && selected === o.id}
          area={area} onSelect={onSelect} onMove={onMove} onSnap={setSnapped} />;
      })}
      {editing && snapped.x && <div className="absolute inset-y-0 left-1/2 w-px bg-accent" aria-hidden />}
      {editing && snapped.y && <div className="absolute inset-x-0 top-1/2 h-px bg-accent" aria-hidden />}
    </div>
  );
}

let gestures = 0;

function Picture({ o, brand, aspect, opacity, editing, selected, area, onSelect, onMove, onSnap }: {
  o: Overlay; brand: Brand | undefined; aspect: AspectRatio | undefined; opacity: number; editing: boolean; selected: boolean;
  area: React.RefObject<HTMLDivElement | null>; onSelect: (id: string) => void;
  onMove: (id: string, at: { x: number; y: number }, gesture: string) => void; onSnap: (s: { x: boolean; y: boolean }) => void;
}) {
  const src = useDebounced(overlayImageUrl(o, aspect, brand), 120);
  const [width, setWidth] = useState(0);
  const drag = useRef<{ dx: number; dy: number; id: string } | null>(null);
  const full = o.type === "endcard";
  const at = (e: React.PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 };
  };
  const clamp = (v: number) => Math.round(Math.min(100, Math.max(0, v)) * 10) / 10;
  const end = () => { drag.current = null; onSnap({ x: false, y: false }); };
  return (
    <img
      src={src}
      alt={`${OVERLAY_LABEL[o.type]} overlay${o.text ? `: ${o.text}` : ""}`}
      draggable={false}
      onLoad={(e) => setWidth(e.currentTarget.naturalWidth)}
      tabIndex={editing ? 0 : undefined}
      data-overlay={o.id}
      className={cn("absolute max-w-none touch-none select-none", full ? "inset-0 size-full" : "-translate-x-1/2 -translate-y-1/2",
        editing && "pointer-events-auto outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent", editing && !full && "cursor-move",
        selected && "outline-2 outline-accent")}
      style={{ opacity, ...(full ? {} : { left: `${o.x}%`, top: `${o.y}%`, width: `${(width / overlayFrame(aspect).width) * 100}%` }) }}
      onPointerDown={editing ? (e) => {
        e.preventDefault();
        onSelect(o.id);
        if (full) return;
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = at(e);
        drag.current = { dx: o.x - p.x, dy: o.y - p.y, id: `drag:overlay-${++gestures}` };
      } : undefined}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const p = at(e);
        const next = { x: clamp(p.x + d.dx), y: clamp(p.y + d.dy) };
        const snap = { x: !e.altKey && Math.abs(next.x - 50) < 1.5, y: !e.altKey && Math.abs(next.y - 50) < 1 };
        onSnap(snap);
        onMove(o.id, { x: snap.x ? 50 : next.x, y: snap.y ? 50 : next.y }, d.id);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={editing && !full ? (e) => {
        const step = e.shiftKey ? 5 : 0.5;
        const [dx, dy] = e.key === "ArrowLeft" ? [-step, 0] : e.key === "ArrowRight" ? [step, 0] : e.key === "ArrowUp" ? [0, -step] : e.key === "ArrowDown" ? [0, step] : [0, 0];
        if (!dx && !dy) return;
        e.preventDefault();
        onMove(o.id, { x: clamp(o.x + dx), y: clamp(o.y + dy) }, `nudge:${o.id}`);
      } : undefined}
    />
  );
}
