import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Table2 } from "lucide-react";
import { cn } from "@/lib/format";
import { IconButton } from "@/components/ui/button";

/*
 * Small SVG charts drawn at their real pixel width, so text and lines never stretch. Rules they share:
 * one measure per chart, hairline grid, values in text colours (never the series colour), a readout on
 * hover and on arrow keys, and every chart can be read as a table.
 */

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Clean round steps from zero (0, 20, 40 …) that cover the largest value. */
export function ticks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * unit).find((s) => s >= raw * 0.999)!;
  return Array.from({ length: Math.ceil((max / step) * 0.999) + 1 }, (_, i) => Number((i * step).toPrecision(12)));
}

export interface TableData { columns: string[]; rows: Array<Array<string>> }

/** Frame of every chart: title, one line on how to read it, and a switch to the same data as a table. */
export function ChartCard({ title, hint, actions, table, children, className, ...rest }: {
  title: ReactNode; hint?: ReactNode; actions?: ReactNode; table?: TableData; children: ReactNode; className?: string; "data-testid"?: string;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={cn("min-w-0 rounded-xl border border-line bg-surface p-4 shadow-xs", className)} {...rest}>
      <header className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-fg">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-fg-muted">{hint}</p>}
        </div>
        <div className="flex items-center gap-1.5">
          {actions}
          {table && table.rows.length > 0 && (
            <IconButton label={asTable ? "Show the chart" : "Show as a table"} size="icon-sm" aria-pressed={asTable} className={cn(asTable && "bg-subtle text-fg")} onClick={() => setAsTable((v) => !v)}><Table2 /></IconButton>
          )}
        </div>
      </header>
      {asTable && table ? <DataTable {...table} /> : children}
    </section>
  );
}

function DataTable({ columns, rows }: TableData) {
  return (
    <div className="max-h-80 overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-surface text-xs text-fg-muted">
          <tr>{columns.map((c, i) => <th scope="col" key={c} className={cn("px-2 py-1.5 font-medium", i ? "text-right" : "text-left")}>{c}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={cn("tabular px-2 py-1.5", j ? "text-right" : "text-left text-fg")}>{v}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

export interface TipRow { label: string; value: string; color?: string; dashed?: boolean }
function ChartTip({ x, width, title, rows }: { x: number; width: number; title: string; rows: TipRow[] }) {
  const left = x > width / 2;
  return (
    <div role="status" className="pointer-events-none absolute top-1 z-10 min-w-32 rounded-lg border border-line bg-surface px-2.5 py-2 text-xs shadow-md" style={left ? { right: width - x + 12 } : { left: x + 12 }}>
      <div className="mb-1 text-fg-muted">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-2 whitespace-nowrap">
          {r.color && <svg width="12" height="4" aria-hidden><line x1="0" x2="12" y1="2" y2="2" stroke={r.color} strokeWidth="2" strokeDasharray={r.dashed ? "3 2" : undefined} /></svg>}
          <span className="tabular font-semibold text-fg">{r.value}</span>
          <span className="text-fg-muted">{r.label}</span>
        </div>
      ))}
    </div>
  );
}

/** SVG path that breaks where a value is missing instead of drawing through it. */
function linePath(points: Array<{ x: number; y: number } | undefined>): string {
  let d = "";
  points.forEach((p, i) => { if (p) d += `${points[i - 1] ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`; });
  return d;
}

export interface LineSeries { label: string; values: Array<number | undefined>; color: string; dashed?: boolean; fill?: boolean }
/**
 * Lines over shared x positions. `positions` (0–1) spaces them unevenly, e.g. seconds of a video;
 * without it they are evenly spaced. `extra` adds lines to the readout.
 */
export function LineChart({ series, labels, positions, axisLabels, format, height = 220, label, extra, max }: {
  series: LineSeries[]; labels: string[]; positions?: number[]; axisLabels?: Array<{ at: number; text: string }>; format: (v: number | undefined) => string;
  height?: number; label: string; extra?: (index: number) => TipRow[]; max?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const n = labels.length;
  const top = max ?? Math.max(0, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
  const yTicks = ticks(top);
  const yMax = max ?? yTicks[yTicks.length - 1];
  const pad = { l: 8 + Math.max(...yTicks.map((t) => format(t).length)) * 7, r: 12, t: 10, b: 24 };
  const w = Math.max(0, width - pad.l - pad.r), h = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (positions ? positions[i] : n > 1 ? i / (n - 1) : 0.5) * w;
  const y = (v: number) => pad.t + h - (Math.min(v, yMax) / yMax) * h;
  const marks = axisLabels ?? (() => {
    const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(w / 80))));
    return labels.flatMap((text, i) => (i % step === 0 ? [{ at: i, text }] : []));
  })();

  const nearest = (clientX: number) => {
    const px = clientX - ref.current!.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    setActive(best);
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setActive((a) => Math.min(n - 1, Math.max(0, a === null ? (step > 0 ? 0 : n - 1) : a + step)));
  };
  return (
    <div>
      {series.length > 1 && <Legend items={series} />}
      <div ref={ref} className="relative" style={{ height }} tabIndex={0} role="group" aria-label={`${label}. Use the arrow keys to read values.`}
        onPointerMove={(e) => nearest(e.clientX)} onPointerLeave={() => setActive(null)} onKeyDown={onKey} onBlur={() => setActive(null)}>
        {width > 0 && n > 0 && (
          <svg width={width} height={height} role="img" aria-label={label}>
            {yTicks.filter((t) => t <= yMax).map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className="stroke-line" strokeWidth="1" />
                <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="tabular fill-fg-muted text-[11px]">{format(t)}</text>
              </g>
            ))}
            {marks.map((m) => <text key={m.at} x={x(m.at)} y={height - 6} textAnchor={m.at === 0 ? "start" : m.at === n - 1 ? "end" : "middle"} className="fill-fg-muted text-[11px]">{m.text}</text>)}
            {active !== null && <line x1={x(active)} x2={x(active)} y1={pad.t} y2={pad.t + h} className="stroke-line-strong" strokeWidth="1" />}
            {series.map((s) => {
              const pts = s.values.map((v, i) => (v === undefined ? undefined : { x: x(i), y: y(v) }));
              const seen = pts.flatMap((p) => (p ? [p] : []));
              return (
                <g key={s.label}>
                  {s.fill && seen.length > 1 && seen.length === pts.length && <path d={`${linePath(pts)}L${seen[seen.length - 1].x},${y(0)}L${seen[0].x},${y(0)}Z`} fill={s.color} opacity="0.1" />}
                  <path d={linePath(pts)} fill="none" stroke={s.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={s.dashed ? "5 4" : undefined} />
                  {/* A day between two gaps has no line; its dot keeps it visible. */}
                  {pts.map((p, i) => p && !s.dashed && !pts[i - 1] && !pts[i + 1] && <circle key={i} cx={p.x} cy={p.y} r="3" fill={s.color} />)}
                  {active !== null && pts[active] && <circle cx={pts[active]!.x} cy={pts[active]!.y} r="4.5" fill={s.color} className="stroke-surface" strokeWidth="2" />}
                </g>
              );
            })}
          </svg>
        )}
        {active !== null && active < n && (
          <ChartTip x={x(active)} width={width} title={labels[active]} rows={[...series.map((s) => ({ label: s.label, value: format(s.values[active]), color: s.color, dashed: s.dashed })), ...(extra?.(active) ?? [])]} />
        )}
      </div>
    </div>
  );
}

export function Legend({ items }: { items: Array<{ label: string; color: string; dashed?: boolean; box?: boolean }> }) {
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-secondary">
      {items.map((s) => (
        <li key={s.label} className="flex items-center gap-1.5">
          {s.box ? <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
            : <svg width="16" height="4" aria-hidden><line x1="0" x2="16" y1="2" y2="2" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? "4 3" : undefined} /></svg>}
          {s.label}
        </li>
      ))}
    </ul>
  );
}

/** Word-sized line; decorative, because the number beside it carries the value. */
export function Sparkline({ values, width = 96, height = 24, stretch, className }: { values: Array<number | undefined>; width?: number; height?: number; /** Fill the box the class gives it. */ stretch?: boolean; className?: string }) {
  const max = Math.max(0, ...values.map((v) => v ?? 0));
  if (values.length < 2 || !max) return <svg width={width} height={height} className={className} aria-hidden />;
  const pts = values.map((v, i) => (v === undefined ? undefined : { x: 2 + (i / (values.length - 1)) * (width - 4), y: height - 2 - (v / max) * (height - 4) }));
  return <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} preserveAspectRatio={stretch ? "none" : undefined} className={className} aria-hidden><path d={linePath(pts)} vectorEffect="non-scaling-stroke" fill="none" stroke="var(--viz-1)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

export interface BarRow { key: string; label: ReactNode; value?: number; display: string; note?: ReactNode; muted?: boolean; title?: string; onClick?: () => void }
/** Horizontal bars with the value at the end; an optional dashed line marks the average. */
export function Bars({ rows, reference, label }: { rows: BarRow[]; reference?: { value: number; label: string }; label: string }) {
  const max = Math.max(reference?.value ?? 0, ...rows.map((r) => r.value ?? 0)) || 1;
  return (
    <div>
      {reference && (
        <p className="mb-2 flex items-center gap-1.5 text-xs text-fg-muted"><span className="h-3 border-l-[1.5px] border-dashed border-fg-secondary" aria-hidden /> {reference.label}</p>
      )}
      <ul aria-label={label} className="space-y-2.5">
        {rows.map((r) => {
          const body = (
            <>
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className={cn("min-w-0 truncate", r.muted ? "text-fg-muted" : "text-fg")}>{r.label}</span>
                <span className="tabular shrink-0 font-medium text-fg">{r.display}</span>
              </span>
              <span className="relative mt-1 block h-2" aria-hidden>
                <span className={cn("absolute inset-y-0 left-0 rounded-r bg-viz-1 transition-[width,opacity] duration-300 group-hover:opacity-80", r.muted && "opacity-40")} style={{ width: `${((r.value ?? 0) / max) * 100}%` }} />
                {reference && <span className="absolute -inset-y-0.5 border-l-[1.5px] border-dashed border-fg-secondary" style={{ left: `${Math.min(100, (reference.value / max) * 100)}%` }} />}
              </span>
              {r.note && <span className="mt-0.5 block text-xs text-fg-muted">{r.note}</span>}
            </>
          );
          return (
            <li key={r.key} title={r.title}>
              {r.onClick ? <button type="button" onClick={r.onClick} className="group block w-full rounded-md text-left">{body}</button> : <div className="group">{body}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export interface ColumnSeries { label: string; color: string; values: Array<number | undefined> }
/** Columns per category, one colour per series; the whole band is the hover target. */
export function Columns({ categories, series, format, height = 200, label, extra, everyLabel = 1 }: {
  categories: string[]; series: ColumnSeries[]; format: (v: number | undefined) => string; height?: number; label: string; extra?: (index: number) => TipRow[]; everyLabel?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const yTicks = ticks(Math.max(0, ...series.flatMap((s) => s.values.map((v) => v ?? 0))));
  const yMax = yTicks[yTicks.length - 1];
  const pad = { l: 8 + Math.max(...yTicks.map((t) => format(t).length)) * 7, r: 4, t: 8, b: 24 };
  const w = Math.max(0, width - pad.l - pad.r), h = height - pad.t - pad.b;
  const band = categories.length ? w / categories.length : 0;
  const gap = 2;
  const bar = Math.max(2, Math.min(24, (band * 0.72 - gap * (series.length - 1)) / series.length));
  const y = (v: number) => pad.t + h - (v / yMax) * h;
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setActive((a) => Math.min(categories.length - 1, Math.max(0, a === null ? 0 : a + step)));
  };
  return (
    <div>
      {series.length > 1 && <Legend items={series.map((s) => ({ ...s, box: true }))} />}
      <div ref={ref} className="relative" style={{ height }} tabIndex={0} role="group" aria-label={`${label}. Use the arrow keys to read values.`} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)} onKeyDown={onKey}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={label}>
            {yTicks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className="stroke-line" strokeWidth="1" />
                <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="tabular fill-fg-muted text-[11px]">{format(t)}</text>
              </g>
            ))}
            {categories.map((c, i) => {
              const start = pad.l + band * i + (band - (bar * series.length + gap * (series.length - 1))) / 2;
              return (
                <g key={c} onPointerEnter={() => setActive(i)}>
                  <rect x={pad.l + band * i} y={pad.t} width={band} height={h + pad.b} className={active === i ? "fill-subtle" : "fill-transparent"} />
                  {series.map((s, j) => {
                    const v = s.values[i];
                    if (!v) return null;
                    const bx = start + j * (bar + gap), by = y(v), bh = pad.t + h - by, r = Math.min(4, bar / 2, bh);
                    return <path key={s.label} d={`M${bx},${by + bh}V${by + r}Q${bx},${by} ${bx + r},${by}H${bx + bar - r}Q${bx + bar},${by} ${bx + bar},${by + r}V${by + bh}Z`} fill={s.color} />;
                  })}
                  {i % everyLabel === 0 && <text x={pad.l + band * (i + 0.5)} y={height - 6} textAnchor="middle" className="fill-fg-muted text-[11px]">{c}</text>}
                </g>
              );
            })}
          </svg>
        )}
        {active !== null && categories[active] !== undefined && (
          <ChartTip x={pad.l + band * (active + 0.5)} width={width} title={categories[active]} rows={[...series.map((s) => ({ label: s.label, value: format(s.values[active]), color: s.color })), ...(extra?.(active) ?? [])]} />
        )}
      </div>
    </div>
  );
}

export interface ScatterPoint { id: string; x: number; y: number; label: string; rows: TipRow[] }
/** Dots with an average line. The nearest dot answers the pointer, so small ones are easy to read and click. */
export function Scatter({ points, formatX, formatY, xLabel, yLabel, reference, onOpen, height = 280, label }: {
  points: ScatterPoint[]; formatX: (v: number) => string; formatY: (v: number) => string; xLabel: string; yLabel: string;
  reference?: { value: number; label: string }; onOpen: (id: string) => void; height?: number; label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<ScatterPoint | null>(null);
  const id = useId();
  const xt = ticks(Math.max(0, ...points.map((p) => p.x))), yt = ticks(Math.max(reference?.value ?? 0, ...points.map((p) => p.y)));
  const pad = { l: 8 + Math.max(...yt.map((t) => formatY(t).length)) * 7, r: 16, t: 22, b: 40 };
  const w = Math.max(0, width - pad.l - pad.r), h = height - pad.t - pad.b;
  const x = (v: number) => pad.l + (v / xt[xt.length - 1]) * w;
  const y = (v: number) => pad.t + h - (v / yt[yt.length - 1]) * h;
  const nearest = (e: { clientX: number; clientY: number }) => {
    const box = ref.current!.getBoundingClientRect();
    const px = e.clientX - box.left, py = e.clientY - box.top;
    let best: ScatterPoint | null = null, distance = 40;
    for (const p of points) { const d = Math.hypot(x(p.x) - px, y(p.y) - py); if (d < distance) { best = p; distance = d; } }
    return best;
  };
  return (
    <div ref={ref} className={cn("relative", active && "cursor-pointer")} style={{ height }} onPointerMove={(e) => setActive(nearest(e))} onPointerLeave={() => setActive(null)}
      onClick={(e) => { const p = nearest(e); if (p) onOpen(p.id); }}>
      {width > 0 && (
        <svg width={width} height={height} role="group" aria-labelledby={id}>
          <title id={id}>{label}</title>
          <text x={0} y={12} className="fill-fg-muted text-[11px]">{yLabel}</text>
          {/* Named above the plot, where no dot can sit on the words. */}
          {reference && <text x={width - pad.r} y={12} textAnchor="end" className="fill-fg-secondary text-[11px]">- - {reference.label}</text>}
          <text x={width - pad.r} y={height - 4} textAnchor="end" className="fill-fg-muted text-[11px]">{xLabel}</text>
          {yt.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} className="stroke-line" strokeWidth="1" />
              <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="tabular fill-fg-muted text-[11px]">{formatY(t)}</text>
            </g>
          ))}
          {xt.map((t, i) => <text key={t} x={x(t)} y={height - pad.b + 16} textAnchor={i === xt.length - 1 ? "end" : "middle"} className="tabular fill-fg-muted text-[11px]">{formatX(t)}</text>)}
          {reference && (
            <g>
              <line x1={pad.l} x2={width - pad.r} y1={y(reference.value)} y2={y(reference.value)} className="stroke-fg-secondary" strokeWidth="1.5" strokeDasharray="6 4" />
            </g>
          )}
          {points.map((p) => (
            <circle key={p.id} cx={x(p.x)} cy={y(p.y)} r={active?.id === p.id ? 7 : 5} fill="var(--viz-1)" fillOpacity={active && active.id !== p.id ? 0.35 : 0.85} className="stroke-surface focus-visible:outline-2" strokeWidth="2"
              tabIndex={0} role="link" aria-label={`${p.label}: ${p.rows.map((r) => `${r.label} ${r.value}`).join(", ")}`} onFocus={() => setActive(p)} onBlur={() => setActive(null)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(p.id); }} />
          ))}
        </svg>
      )}
      {active && <ChartTip x={x(active.x)} width={width} title={active.label} rows={active.rows} />}
    </div>
  );
}
