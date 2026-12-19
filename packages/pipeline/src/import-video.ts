import fs from "node:fs";
import path from "node:path";
import { ASPECTS, ProjectMetadata, adDir, ensureDir, overlayFrame, type Aspect, type Beat, type WordTimestamp } from "@ai-ads/core";
import { config } from "./config.js";
import { resolveFfmpegBin } from "./ffmpeg-render.js";
import { FFPROBE_TIMEOUT_MS, ffmpegTimeoutMs, probeMediaDurationMs, runMedia } from "./media-exec.js";
import { saveMetadata } from "./produce.js";
import { saveRenderVersion, settingsSnapshot } from "./versions.js";
import { joinedWords, storeJoinedWords } from "./sequence.js";

/** Ads and creator clips; a longer film is almost certainly the wrong file. */
export const MAX_IMPORT_MS = 10 * 60_000;
const MIN_SHOT_MS = 400;

const userError = (message: string) => Object.assign(new Error(message), { status: 400 });

/** The project format closest to a video's own shape. */
export function nearestAspect(width: number, height: number): Aspect {
  const shape = Math.log(width / height);
  const distance = (a: Aspect) => { const f = overlayFrame(a); return Math.abs(Math.log(f.width / f.height) - shape); };
  return [...ASPECTS].sort((a, b) => distance(a) - distance(b))[0];
}

/** The video's own shots, from ffmpeg's scene times, as cuts that all show the original footage. */
export function shotsFromScenes(sceneMs: number[], durationMs: number): Beat[] {
  const starts = [0];
  for (const ms of [...sceneMs].sort((a, b) => a - b)) {
    if (ms - starts[starts.length - 1] >= MIN_SHOT_MS && durationMs - ms >= MIN_SHOT_MS && starts.length < 250) starts.push(Math.round(ms));
  }
  return starts.map((startMs, i) => ({ startMs, endMs: starts[i + 1] ?? durationMs, kind: "talking_head" }));
}

async function probe(file: string): Promise<{ width: number; height: number; hasAudio: boolean; durationMs: number }> {
  try {
    const { stdout } = await runMedia("ffprobe", ["-v", "error", "-show_entries",
      "stream=codec_type,width,height:stream_disposition=attached_pic:stream_side_data=rotation:format=duration", "-of", "json", file], { timeoutMs: FFPROBE_TIMEOUT_MS });
    const info = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; width?: number; height?: number; disposition?: { attached_pic?: number }; side_data_list?: Array<{ rotation?: number }> }>;
    };
    const video = info.streams?.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
    const durationMs = Math.round(Number(info.format?.duration) * 1000);
    if (!video?.width || !video.height || !(durationMs > 0)) throw new Error("no video");
    // Phones store portrait video lying down with a rotation flag.
    const turned = Math.abs(video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
    const [width, height] = turned ? [video.height, video.width] : [video.width, video.height];
    return { width, height, durationMs, hasAudio: !!info.streams?.some((s) => s.codec_type === "audio") };
  } catch {
    throw userError("That file could not be read as a video. Use an MP4, MOV or WebM file.");
  }
}

export async function sceneTimes(file: string, durationMs: number): Promise<number[]> {
  try {
    const { stdout } = await runMedia(resolveFfmpegBin(), ["-hide_banner", "-nostats", "-v", "error", "-i", file,
      "-vf", "scale=320:-2,select='gt(scene,0.3)',metadata=print:file=-", "-an", "-f", "null", "-"], { timeoutMs: ffmpegTimeoutMs(durationMs) });
    return [...stdout.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]) * 1000);
  } catch { return []; } // One long shot; it can still be split by hand.
}

/**
 * One format every browser and the renderer can read: H.264, 30 fps, the short side at most 1080 px, and always an audio
 * track (silent if there is none). Returns the length in ms.
 */
export async function normalizeVideo(file: string, out: string, known?: Awaited<ReturnType<typeof probe>>): Promise<number> {
  const info = known ?? await probe(file);
  if (info.durationMs > MAX_IMPORT_MS) throw userError(`This video is ${Math.round(info.durationMs / 60_000)} minutes long. Videos up to 10 minutes can be used.`);
  const pending = `${out}.pending.mp4`;
  try {
    await runMedia(resolveFfmpegBin(), ["-v", "error", "-y", "-i", file,
      ...(info.hasAudio ? [] : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]),
      "-map", "0:v:0", "-map", info.hasAudio ? "0:a:0" : "1:a", ...(info.hasAudio ? [] : ["-shortest"]),
      "-vf", "scale='if(gt(iw,ih),-2,min(1080,iw))':'if(gt(iw,ih),min(1080,ih),-2)',scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,fps=30,format=yuv420p",
      "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-g", "30", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
      "-map_metadata", "-1", "-movflags", "+faststart", pending], { timeoutMs: ffmpegTimeoutMs(info.durationMs) });
    fs.renameSync(pending, out);
  } finally { fs.rmSync(pending, { force: true }); }
  return probeMediaDurationMs(out);
}

export type ImportSource = { from: "file" | "meta"; name?: string; adId?: string };

/**
 * Makes a project from a finished video. The footage takes the place of the presenter clip, so cuts, B-roll, captions,
 * overlays and music work as in any other project. Nothing is generated and nothing is paid for.
 */
export async function importVideo(file: string, title: string, source: ImportSource, id = `import_${Date.now()}`): Promise<ProjectMetadata> {
  const info = await probe(file);
  if (info.durationMs > MAX_IMPORT_MS) throw userError(`This video is ${Math.round(info.durationMs / 60_000)} minutes long. Videos up to 10 minutes can be imported.`);
  const dir = adDir(id);
  if (fs.existsSync(dir)) throw Object.assign(new Error("A project with this id already exists"), { status: 409 });
  const aspect = nearestAspect(info.width, info.height);
  const out = path.join(ensureDir(path.join(dir, "out")), "final.mp4");
  const main = path.join(dir, "main.mp4");
  try {
    await normalizeVideo(file, main, info);
    const durationMs = await probeMediaDurationMs(main);
    const beats = shotsFromScenes(await sceneTimes(main, durationMs), durationMs);
    fs.writeFileSync(path.join(dir, "beats.json"), JSON.stringify({ introMs: 0, imported: true, beats }, null, 2));
    fs.copyFileSync(main, out);
    const now = new Date().toISOString();
    const meta = ProjectMetadata.parse({
      id, title: title.trim().slice(0, 120) || "Imported video", scriptDe: "", aspectRatio: aspect, fullAvatar: true,
      imported: { ...source, width: info.width, height: info.height },
      avatar: { heygenAvatarId: "", name: "Imported video" },
      // The footage is finished: its own sound and look, and usually its own captions and music.
      avatarVolume: 1, finish: { grain: 0, matchColor: false }, captions: { presetId: "none" },
      music: { enabled: false }, status: "done", outputFile: out, createdAt: now, updatedAt: now, renderedAt: now,
    });
    meta.renderedWith = settingsSnapshot(meta);
    saveMetadata(meta);
    // The untouched original stays in the version history.
    saveRenderVersion(meta, out);
    return meta;
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

const transcriptFile = (id: string) => path.join(adDir(id), "transcript.json");

/** The spoken words of an imported video, or none when it was not transcribed. */
export function importedWords(id: string): WordTimestamp[] {
  const joined = joinedWords(id);
  if (joined) return joined;
  try { return (JSON.parse(fs.readFileSync(transcriptFile(id), "utf-8")) as { words?: WordTimestamp[] }).words ?? []; } catch { return []; }
}

/** The cuts an imported video came with. They are never planned automatically: B-roll must not land on a finished ad. */
export function importedBeats(id: string, durationMs: number): Beat[] {
  try {
    const { beats } = JSON.parse(fs.readFileSync(path.join(adDir(id), "beats.json"), "utf-8")) as { beats?: Beat[] };
    if (beats?.length && Math.abs(beats[beats.length - 1].endMs - durationMs) <= 100) return beats;
  } catch { /* one shot */ }
  return [{ startMs: 0, endMs: durationMs, kind: "talking_head" }];
}

type ScribeWord = { text?: string; start?: number | null; end?: number | null; type?: string };

/** ElevenLabs' transcript as caption words: spaces and sounds ("[music]") are left out, times kept in order. */
export function wordsFromScribe(words: ScribeWord[] | undefined, durationMs: number): WordTimestamp[] {
  let last = 0;
  return (words ?? []).flatMap((w) => {
    const word = w.text?.trim();
    if (!word || (w.type && w.type !== "word") || typeof w.start !== "number" || typeof w.end !== "number") return [];
    const startMs = Math.min(durationMs, Math.max(last, Math.round(w.start * 1000)));
    const endMs = Math.min(durationMs, Math.max(startMs, Math.round(w.end * 1000)));
    last = endMs;
    return endMs > startMs ? [{ word, startMs, endMs }] : [];
  });
}

/** What is said in a video (ElevenLabs speech to text, paid). */
export async function transcribeVideo(file: string, fetchImpl: typeof fetch = fetch): Promise<{ text: string; words: WordTimestamp[] }> {
  const audio = `${file}.transcribe-${process.pid}.mp3`;
  const durationMs = await probeMediaDurationMs(file);
  try {
    await runMedia(resolveFfmpegBin(), ["-v", "error", "-y", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "64k", audio], { timeoutMs: ffmpegTimeoutMs(durationMs) });
    const form = new FormData();
    form.set("model_id", config.elevenLabsTranscribeModel());
    form.set("language_code", config.elevenLabsLanguage());
    form.set("timestamps_granularity", "word");
    form.set("tag_audio_events", "false");
    form.set("file", new Blob([fs.readFileSync(audio)], { type: "audio/mpeg" }), "audio.mp3");
    const res = await fetchImpl("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST", headers: { "xi-api-key": config.elevenLabsApiKey() }, body: form, signal: AbortSignal.timeout(300_000),
    });
    if (!res.ok) throw new Error(`ElevenLabs could not transcribe the video: ${res.status} ${(await res.text()).slice(0, 300)}`);
    const data = await res.json() as { text?: string; words?: ScribeWord[] };
    const words = wordsFromScribe(data.words, durationMs);
    if (!words.length) throw userError("No speech was found in this video.");
    return { text: data.text?.trim() || words.map((w) => w.word).join(" "), words };
  } finally { fs.rmSync(audio, { force: true }); }
}

/** Listens to an imported video and stores its words for captions. */
export async function transcribeImport(meta: ProjectMetadata, fetchImpl: typeof fetch = fetch): Promise<WordTimestamp[]> {
  if (!meta.imported) throw userError("Only imported videos are transcribed");
  const { text, words } = await transcribeVideo(path.join(adDir(meta.id), "main.mp4"), fetchImpl);
  // A video joined from pieces keeps these words for the join; the original's own words stay as they were.
  if (!storeJoinedWords(meta.id, words)) fs.writeFileSync(transcriptFile(meta.id), JSON.stringify({ text, words }, null, 2));
  return words;
}

/** Meta serves ad videos from its own CDN; anything else is refused. */
export function isMetaVideoUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && /(^|\.)(fbcdn\.net|facebook\.com|cdninstagram\.com)$/i.test(url.hostname);
  } catch { return false; }
}

export async function downloadMetaVideo(url: string, file: string, fetchImpl: typeof fetch = fetch, maxBytes = 1024 * 1024 * 1024): Promise<void> {
  if (!isMetaVideoUrl(url)) throw new Error("Meta returned an unexpected video address");
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok || !res.body) throw new Error(`The video could not be downloaded from Meta (${res.status})`);
  const out = fs.openSync(file, "w");
  let size = 0;
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > maxBytes) throw new Error("This video is too large to import");
      fs.writeSync(out, chunk);
    }
  } finally { fs.closeSync(out); }
}
