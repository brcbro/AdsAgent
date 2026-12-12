import fs from "node:fs";
import path from "node:path";
import { MUSIC_DIR, REPO_ROOT } from "./paths.js";

/** Music styles, so premium and non-trading clients get something other than phonk. */
export const MUSIC_MOODS = [
  { id: "energetic", label: "Energetic", description: "Punchy social / TikTok beds" },
  { id: "corporate", label: "Corporate", description: "Calm, modern business and finance" },
  { id: "premium", label: "Premium", description: "Cinematic, high-end and luxury" },
  { id: "warm", label: "Warm", description: "Family, everyday life, friendly" },
  { id: "wellness", label: "Wellness", description: "Soft and calm: health, care, wellbeing" },
] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number]["id"];
const MOOD_IDS = new Set<string>(MUSIC_MOODS.map((m) => m.id));

/** Music style suggested for each strategy tone. */
export const TONE_MUSIC_MOOD: Record<"energetic" | "professional" | "premium" | "warm", MusicMood> = {
  energetic: "energetic",
  professional: "corporate",
  premium: "premium",
  warm: "warm",
};

export type MusicTrack = {
  id: string;
  title: string;
  artist: string;
  /** Path relative to repo root, e.g. data/music/01-funk-abnormal.mp3 */
  file: string;
  /** yt-dlp search query (preferred — direct URLs often go unavailable) */
  searchQuery: string;
  youtubeUrl?: string;
  /** Unset means "energetic" (the bundled phonk tracks). */
  mood?: MusicMood;
  /** Added by the user (a file in data/music named "<mood>--<title>--<artist>.mp3"). */
  custom?: boolean;
};

/** Top phonk / reel background tracks — synced via `pnpm music-sync`. */
export const MUSIC_TRACKS: MusicTrack[] = [
  {
    id: "funk-abnormal",
    title: "FUNK ABNORMAL (Ultra Slowed)",
    artist: "DJ V12",
    file: "data/music/01-funk-abnormal.mp3",
    searchQuery: "DJ V12 FUNK ABNORMAL ultra slowed",
    youtubeUrl: "https://www.youtube.com/watch?v=vv-jaSGbNhQ",
  },
  {
    id: "metamorphosis",
    title: "METAMORPHOSIS",
    artist: "INTERWORLD",
    file: "data/music/02-metamorphosis.mp3",
    searchQuery: "INTERWORLD METAMORPHOSIS phonk",
  },
  {
    id: "close-eyes",
    title: "Close Eyes",
    artist: "DVRST",
    file: "data/music/03-close-eyes.mp3",
    searchQuery: "DVRST Close Eyes slowed",
  },
  {
    id: "phonky-town",
    title: "Phonky Town",
    artist: "PlayaPhonk",
    file: "data/music/04-phonky-town.mp3",
    searchQuery: "PlayaPhonk Phonky Town",
  },
  {
    id: "murder-in-my-mind",
    title: "Murder In My Mind",
    artist: "Kordhell",
    file: "data/music/05-murder-in-my-mind.mp3",
    searchQuery: "Kordhell Murder In My Mind phonk",
  },
  {
    id: "after-dark",
    title: "After Dark",
    artist: "Mr.Kitty",
    file: "data/music/06-after-dark.mp3",
    searchQuery: "Mr Kitty After Dark slowed",
  },
  {
    id: "scopin",
    title: "Scopin",
    artist: "Kordhell",
    file: "data/music/07-scopin.mp3",
    searchQuery: "Kordhell Scopin phonk",
  },
  {
    id: "giga-chad",
    title: "Can You Feel My Heart (Phonk)",
    artist: "Bring Me The Horizon",
    file: "data/music/08-giga-chad.mp3",
    searchQuery: "Can You Feel My Heart phonk remix slowed",
  },
  {
    id: "why-not",
    title: "Why Not",
    artist: "Ghostface Playa",
    file: "data/music/09-why-not.mp3",
    searchQuery: "Ghostface Playa Why Not phonk",
  },
  {
    id: "king",
    title: "King",
    artist: "Kanade",
    file: "data/music/10-king.mp3",
    searchQuery: "Kanade King phonk slowed",
  },
];

export function getMusicTrack(id: string): MusicTrack | undefined {
  return MUSIC_TRACKS.find((t) => t.id === id);
}

export function getMusicTrackByFile(file: string): MusicTrack | undefined {
  return MUSIC_TRACKS.find((t) => t.file === file);
}

export function musicTrackAvailable(track: MusicTrack): boolean {
  return fs.existsSync(path.join(REPO_ROOT, track.file));
}

const AUDIO_FILE = /\.(mp3|m4a|wav|aac|ogg)$/i;

/**
 * Reads a user track's style, title and artist from its file name: "premium--Morning Light--Studio Nord.mp3".
 * Files without a known style prefix are not user tracks (the bundled ones carry their info in MUSIC_TRACKS).
 */
export function parseCustomTrackName(fileName: string): { mood: MusicMood; title: string; artist: string } | null {
  if (!AUDIO_FILE.test(fileName)) return null;
  const parts = fileName.replace(AUDIO_FILE, "").split("--").map((p) => p.trim());
  const mood = parts[0]?.toLowerCase();
  if (parts.length < 2 || !mood || !MOOD_IDS.has(mood) || !parts[1]) return null;
  return { mood: mood as MusicMood, title: parts[1].replace(/[_]+/g, " "), artist: (parts[2] ?? "").replace(/[_]+/g, " ") };
}

/** File name for an uploaded track; parseCustomTrackName reads it back. */
export function customTrackFileName(mood: MusicMood, title: string, artist: string | undefined, ext: string): string {
  const clean = (s: string) => s.normalize("NFKD").replace(/\p{M}+/gu, "").replace(/[^A-Za-z0-9 _.-]+/g, " ").replace(/\s+/g, " ").replace(/--+/g, "-").trim().slice(0, 80);
  const t = clean(title) || "Untitled";
  const a = artist ? clean(artist) : "";
  return `${mood}--${t}${a ? `--${a}` : ""}.${ext.replace(/^\./, "").toLowerCase()}`;
}

/** Tracks the user added to data/music (see parseCustomTrackName). */
export function listCustomMusicTracks(dir: string = MUSIC_DIR): MusicTrack[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort().flatMap((name) => {
    const info = parseCustomTrackName(name);
    if (!info) return [];
    return [{
      id: `custom-${name.replace(AUDIO_FILE, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      title: info.title, artist: info.artist, mood: info.mood, custom: true,
      file: `data/music/${name}`, searchQuery: "",
    }];
  });
}

/** Bundled and user tracks, each with its style. */
export function allMusicTracks(): MusicTrack[] {
  return [...MUSIC_TRACKS.map((t) => ({ ...t, mood: t.mood ?? ("energetic" as const) })), ...listCustomMusicTracks()];
}

export function listMusicTracksForApi(): Array<
  MusicTrack & { available: boolean; previewUrl: string }
> {
  return allMusicTracks().map((t) => ({
    ...t,
    available: musicTrackAvailable(t),
    previewUrl: `/data/music/${encodeURIComponent(path.basename(t.file))}`,
  }));
}

/** Legacy default path — first track in catalog. */
export const DEFAULT_MUSIC_FILE = MUSIC_TRACKS[0].file;

export function ensureMusicDir(): string {
  if (!fs.existsSync(MUSIC_DIR)) fs.mkdirSync(MUSIC_DIR, { recursive: true });
  return MUSIC_DIR;
}
