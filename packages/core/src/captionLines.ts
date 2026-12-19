/*
 * How caption words form lines, and how a corrected line gets its timing. No imports: the renderer and the
 * browser both use this file, so the preview always breaks lines exactly where the export does.
 */

export type CaptionWord = {
  word: string;
  startMs: number;
  endMs: number;
  /** Always starts a new caption line, whatever the style's line length. */
  newLine?: boolean;
};

/** Where each caption line starts and ends in the word list (`to` is exclusive). */
export function captionLines(words: CaptionWord[], perLine: number): Array<{ from: number; to: number }> {
  const lines: Array<{ from: number; to: number }> = [];
  words.forEach((w, i) => {
    const line = lines[lines.length - 1];
    if (!line || w.newLine || i - line.from >= perLine) lines.push({ from: i, to: i + 1 });
    else line.to = i + 1;
  });
  return lines;
}

/** Identifies the voice a correction was made for: other words or other timing means another voice. */
export function voiceKey(words: CaptionWord[]): string {
  return `${words.length}|${words[words.length - 1]?.endMs ?? 0}|${words.map((w) => w.word).join(" ")}`;
}

/**
 * Replaces the text of words `from`…`to`. Unchanged words keep their timing; new ones share the time of the words
 * they replace, longer words getting more of it. The lines around it stay as they were. Empty text removes the line.
 */
export function retextLine(words: CaptionWord[], from: number, to: number, text: string): CaptionWord[] {
  const old = words.slice(from, to);
  const typed = text.trim().split(/\s+/).filter(Boolean);
  if (!old.length || old.map((w) => w.word).join(" ") === typed.join(" ")) return words;
  if (typed.length === old.length) {
    return [...words.slice(0, from), ...old.map((w, i) => ({ ...w, word: typed[i] })), ...words.slice(to)];
  }
  // Keep the next line where it is now that this one has another number of words.
  const after = words.slice(to).map((w, i) => (i === 0 ? { ...w, newLine: true } : w));
  if (!typed.length) return [...words.slice(0, from), ...after];

  let head = 0;
  while (head < old.length && head < typed.length && old[head].word === typed[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < typed.length - head && old[old.length - 1 - tail].word === typed[typed.length - 1 - tail]) tail++;
  // Words only added: they share the time of the word before them (or after, at the start of the line).
  if (head + tail === old.length) { if (head) head--; else tail--; }

  const [startMs, endMs] = [old[head]?.startMs ?? old[0].startMs, old[old.length - 1 - tail].endMs];
  const fresh = typed.slice(head, typed.length - tail);
  const total = fresh.reduce((n, w) => n + w.length, 0);
  let sum = 0;
  const at = () => Math.round(startMs + ((endMs - startMs) * sum) / Math.max(total, 1));
  const timed = fresh.map((word): CaptionWord => {
    const start = at();
    sum += word.length;
    return { word, startMs: start, endMs: at() };
  });
  const line = [...old.slice(0, head), ...timed, ...old.slice(old.length - tail)].map(({ newLine: _n, ...w }, i) => (i === 0 ? { ...w, newLine: true } : w));
  return [...words.slice(0, from), ...line, ...after];
}
