import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { cn, timecode } from "@/lib/format";
import type { CaptionWord } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Hint, Section, Skeleton } from "@/components/ui/primitives";
import { captionLines, retextLine } from "../../../../../../core/src/captionLines";
import { seekTo, usePlayhead } from "../playhead";
import { useCaptionWords } from "../useCaptionWords";
import { useStudio } from "../studio-context";

/** Word-by-word styles show single words; they are edited in short runs instead. */
const WORDS_PER_ROW = 6;

/** Correct what the captions say, line by line. The voice, the script and the timing around a line stay as they are. */
export function CaptionTextSection({ perLine }: { perLine: number }) {
  const { draft } = useStudio();
  const { query, spoken, voice, corrected, outdated, words } = useCaptionWords();
  const list = useRef<HTMLOListElement>(null);
  const lines = captionLines(words, perLine === 1 ? WORDS_PER_ROW : perLine);
  const current = usePlayhead((ms) => lines.findIndex((l) => ms >= words[l.from].startMs && ms < words[l.to - 1].endMs));

  // Follow playback inside the list only; never while someone is typing in it.
  useEffect(() => {
    const box = list.current;
    const row = box?.children[current] as HTMLElement | undefined;
    if (!box || !row || box.contains(document.activeElement)) return;
    const top = row.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top - box.clientHeight / 3;
  }, [current]);

  const commit = (from: number, to: number, text: string) => {
    const next = retextLine(words, from, to, text);
    if (next === words) return;
    // Typing the spoken words back in is the same as having no correction.
    const original = next.length === spoken.length && next.every((w, i) => w.word === spoken[i].word);
    draft.update({ captionText: original ? undefined : { voice, words: next } }, `caption-text:${Date.now()}`);
  };
  const focusRow = (i: number) => setTimeout(() => list.current?.querySelector<HTMLInputElement>(`[data-row="${i}"]`)?.focus(), 0);

  return (
    <Section
      title="Caption text"
      description="Fix a wrong word or number. This changes the captions only, not the voice or the script."
      actions={draft.draft?.captionText ? (
        <Button size="sm" variant="ghost" onClick={() => draft.update({ captionText: undefined }, "caption-text:reset")}><RotateCcw /> Use spoken words</Button>
      ) : undefined}
    >
      {outdated && <Hint className="text-warning">Your corrections were made for an earlier voice, so they are not used.</Hint>}
      {query.isPending ? <Skeleton className="h-40" />
        : !spoken.length ? <Hint>The text can be edited once the video has been rendered.</Hint>
        : !lines.length ? <Hint>All captions were removed. Choose “Use spoken words” to bring them back.</Hint> : (
          <>
            <ol ref={list} className="relative max-h-72 space-y-1 overflow-y-auto pr-1" aria-label="Caption lines">
              {lines.map((l, i) => (
                <Row key={l.from} index={i} words={words.slice(l.from, l.to)} current={i === current}
                  onCommit={(text) => commit(l.from, l.to, text)} onNext={() => focusRow(i + 1)} />
              ))}
            </ol>
            <Hint>{corrected ? "Corrected captions. " : ""}Enter saves and goes to the next line. Clear a line to remove it.</Hint>
          </>
        )}
    </Section>
  );
}

function Row({ index, words, current, onCommit, onNext }: {
  index: number; words: CaptionWord[]; current: boolean; onCommit: (text: string) => void; onNext: () => void;
}) {
  const text = words.map((w) => w.word).join(" ");
  const [value, setValue] = useState(text);
  const cancelled = useRef(false);
  useEffect(() => setValue(text), [text]);
  const save = () => { if (value !== text) onCommit(value); };
  const start = words[0].startMs;
  return (
    <li className={cn("flex items-center gap-2 rounded-md border px-1.5 py-1 focus-within:border-accent", current ? "border-accent bg-accent-subtle" : "border-transparent")}>
      <button type="button" className="tabular w-9 shrink-0 text-left text-xs text-fg-muted hover:text-accent" aria-label={`Go to ${timecode(start / 1000)}`} onClick={() => seekTo(start)}>
        {timecode(start / 1000)}
      </button>
      <input
        data-row={index}
        value={value}
        maxLength={400}
        lang="de"
        spellCheck
        aria-label={`Caption line ${index + 1}`}
        className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none"
        onFocus={() => seekTo(start)}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => { if (cancelled.current) cancelled.current = false; else save(); }}
        onKeyDown={(e) => {
          // Ctrl+Enter (render) and Ctrl+S (save) must include what is being typed.
          if (e.ctrlKey || e.metaKey) { if (e.key === "Enter" || e.key.toLowerCase() === "s") save(); return; }
          if (e.key === "Enter") { e.preventDefault(); save(); onNext(); }
          if (e.key === "Escape") { cancelled.current = true; setValue(text); e.currentTarget.blur(); }
        }}
      />
    </li>
  );
}
