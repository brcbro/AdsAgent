import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { REPO_ROOT } from "@ai-ads/core";
import { apiRequest } from "./heygen.js";
import { config } from "./config.js";
import { FFPROBE_TIMEOUT_MS, runMedia } from "./media-exec.js";

/**
 * Digital twin of a real creator (HeyGen API v3), step by step. Progress is saved in data/twins/<name>.json, so
 * every step can be rerun safely and picks up where it stopped.
 *
 *   pnpm twin create  <name> <training.mp4>   Check the footage, upload it (direct upload, ≤ 200 MB) and start training
 *   pnpm twin consent <name> [--reroute=URL]   Get the consent link for the creator (valid 24 h; rerun for a new one)
 *   pnpm twin status  <name> [--wait]          Training and consent status (--wait polls until both are final)
 *   pnpm twin voice   <name> <sample.mp3> …    Clone the creator's voice in ElevenLabs (Instant Voice Cloning)
 *
 * Footage: 15–600 s (about 2 min is best), mp4, 1080p, one person facing the camera the whole time, clear speech.
 * The twin can render only after training is "completed" AND consent is "accepted". Then choose it in the editor
 * under My avatars (Refresh avatars in Settings) and render with Avatar V.
 *
 * Built from HeyGen's public docs (avatar-from-video, avatar-consent, direct-upload); not yet run against real footage.
 */

const TWIN_DIR = path.join(REPO_ROOT, "data", "twins");
const MAX_BYTES = 200 * 1024 * 1024;

type TwinState = {
  name: string; footage?: string; footageSha256?: string; createKey?: string;
  assetId?: string; uploadCompleted?: boolean;
  groupId?: string; lookId?: string; defaultVoiceId?: string;
  trainingStatus?: string; trainingError?: string;
  consentUrl?: string; consentRequestedAt?: string; consentStatus?: string | null;
  elevenLabsVoiceId?: string;
};

const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-$/g, "");
const statePath = (name: string) => path.join(TWIN_DIR, `${slug(name)}.json`);
function load(name: string): TwinState {
  const p = statePath(name);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) as TwinState : { name };
}
function save(state: TwinState) {
  fs.mkdirSync(TWIN_DIR, { recursive: true });
  fs.writeFileSync(`${statePath(state.name)}.tmp`, JSON.stringify(state, null, 2));
  fs.renameSync(`${statePath(state.name)}.tmp`, statePath(state.name));
}
const json = (body: unknown, key?: string): RequestInit => ({
  method: "POST", body: JSON.stringify(body),
  headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
});

/** Duration and size of the training clip, checked against HeyGen's limits before anything is uploaded. */
export async function checkFootage(file: string): Promise<{ seconds: number; width: number; height: number; bytes: number; problems: string[] }> {
  const { stdout } = await runMedia("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration",
    "-of", "json", file], { timeoutMs: FFPROBE_TIMEOUT_MS });
  const info = JSON.parse(stdout) as { streams?: Array<{ width?: number; height?: number }>; format?: { duration?: string } };
  const seconds = Number(info.format?.duration ?? 0);
  const width = info.streams?.[0]?.width ?? 0; const height = info.streams?.[0]?.height ?? 0;
  const bytes = fs.statSync(file).size;
  const problems: string[] = [];
  if (seconds < 15 || seconds > 600) problems.push(`is ${seconds.toFixed(0)} s long; HeyGen needs 15–600 s (about 2 min is best)`);
  const longEdge = Math.max(width, height);
  if (longEdge < 640 || longEdge > 4096) problems.push(`is ${width}×${height}; the long edge must be 640–4096 px (1080p recommended)`);
  if (bytes > MAX_BYTES) problems.push(`is ${(bytes / 1024 / 1024).toFixed(0)} MB; direct upload takes at most 200 MB (re-encode, e.g. ffmpeg -crf 23)`);
  if (!/\.(mp4|webm|mov)$/i.test(file)) problems.push("should be an .mp4 (or .webm / .mov)");
  return { seconds, width, height, bytes, problems };
}

async function create(name: string, file: string) {
  if (!fs.existsSync(file)) throw new Error(`No such file: ${file}`);
  const check = await checkFootage(file);
  console.log(`Footage: ${check.seconds.toFixed(0)} s, ${check.width}×${check.height}, ${(check.bytes / 1024 / 1024).toFixed(1)} MB`);
  if (check.problems.length) throw new Error(`The footage ${check.problems.join("; ")}`);
  const sha = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  let state = load(name);
  if (state.footageSha256 && state.footageSha256 !== sha) {
    console.log("Different footage than last time: starting a new upload.");
    state = { name };
  }
  state.footage = path.resolve(file); state.footageSha256 = sha; state.createKey ??= randomUUID(); save(state);

  if (!state.assetId || !state.uploadCompleted) {
    const contentType = /\.webm$/i.test(file) ? "video/webm" : /\.mov$/i.test(file) ? "video/quicktime" : "video/mp4";
    const { data } = await apiRequest<{ asset_id: string; upload_url: string; upload_headers?: Record<string, string> }>("/assets/direct-uploads",
      json({ filename: path.basename(file), content_type: contentType, size_bytes: check.bytes, checksum_sha256: sha }, `${state.createKey}:upload`));
    state.assetId = data.asset_id; save(state);
    console.log(`Uploading ${(check.bytes / 1024 / 1024).toFixed(1)} MB…`);
    // Only the headers HeyGen returned: the upload URL is pre-signed and must not get the API key.
    const put = await fetch(data.upload_url, { method: "PUT", headers: data.upload_headers ?? {}, body: fs.readFileSync(file),
      signal: AbortSignal.timeout(30 * 60_000) });
    if (!put.ok) throw new Error(`Upload failed: ${put.status} ${await put.text().catch(() => "")}`.trim());
    await apiRequest(`/assets/${encodeURIComponent(data.asset_id)}/complete`, json({}));
    state.uploadCompleted = true; save(state);
  }
  if (!state.lookId) {
    const { data } = await apiRequest<{ avatar_item?: { id: string; default_voice_id?: string }; avatar_group?: { id: string } }>("/avatars",
      json({ type: "digital_twin", name, file: { type: "asset_id", asset_id: state.assetId } }, `${state.createKey}:create`));
    if (!data.avatar_item?.id || !data.avatar_group?.id) throw new Error("HeyGen returned no avatar look or group ID");
    state.lookId = data.avatar_item.id; state.groupId = data.avatar_group.id; state.defaultVoiceId = data.avatar_item.default_voice_id;
    state.trainingStatus = "processing"; save(state);
  }
  console.log(`Training started. Look ${state.lookId}, group ${state.groupId}.`);
  console.log(`Next: pnpm twin consent "${name}"  (the creator records a short statement), then pnpm twin status "${name}" --wait`);
}

async function consent(name: string, reroute?: string) {
  const state = load(name);
  if (!state.groupId) throw new Error(`Run pnpm twin create "${name}" <video> first`);
  const { data } = await apiRequest<{ url?: string; avatar_group?: { consent_status?: string | null } }>(
    `/avatars/${encodeURIComponent(state.groupId)}/consent`, json(reroute ? { reroute_url: reroute } : {}, randomUUID()));
  state.consentUrl = data.url; state.consentRequestedAt = new Date().toISOString();
  state.consentStatus = data.avatar_group?.consent_status ?? state.consentStatus; save(state);
  if (!data.url) throw new Error("HeyGen returned no consent link (enterprise accounts upload a consent video instead)");
  console.log(`Send this link to ${name}. It is valid for 24 hours; rerun this command for a new one:\n\n  ${data.url}\n`);
}

async function status(name: string, wait: boolean) {
  const state = load(name);
  if (!state.lookId || !state.groupId) throw new Error(`Run pnpm twin create "${name}" <video> first`);
  for (;;) {
    const look = (await apiRequest<{ status?: string; error?: { code?: string; message?: string } }>(`/avatars/looks/${encodeURIComponent(state.lookId)}`)).data;
    const group = (await apiRequest<{ consent_status?: string | null; status?: string; error?: { message?: string } }>(`/avatars/${encodeURIComponent(state.groupId)}`)).data;
    state.trainingStatus = look.status; state.trainingError = look.error?.message; state.consentStatus = group.consent_status ?? null; save(state);
    console.log(`Training: ${look.status ?? "unknown"}${look.error?.message ? ` (${look.error.message})` : ""} · Consent: ${group.consent_status ?? "not requested"}${group.error?.message ? ` (${group.error.message})` : ""}`);
    const trainingDone = look.status === "completed" || look.status === "failed";
    const consentDone = group.consent_status === "accepted" || group.consent_status === "rejected";
    if (look.status === "completed" && group.consent_status === "accepted") {
      console.log(`Ready. Look ID ${state.lookId}${state.defaultVoiceId ? `, cloned HeyGen voice ${state.defaultVoiceId}` : ""}. Refresh avatars in Settings and pick it under My avatars.`);
      return;
    }
    if (!wait || (trainingDone && consentDone) || look.status === "failed") return;
    await new Promise((r) => setTimeout(r, 30_000));
  }
}

async function voice(name: string, samples: string[]) {
  if (!samples.length) throw new Error("Give one or more clean voice samples (mp3/wav, 1–2 min in total)");
  for (const f of samples) if (!fs.existsSync(f)) throw new Error(`No such file: ${f}`);
  const state = load(name);
  const form = new FormData();
  form.append("name", `${name} (Ad Studio)`);
  form.append("description", `Instant voice clone of ${name} for Ad Studio`);
  for (const f of samples) form.append("files", new Blob([fs.readFileSync(f)]), path.basename(f));
  const res = await fetch("https://api.elevenlabs.io/v1/voices/add", { method: "POST", headers: { "xi-api-key": config.elevenLabsApiKey() },
    body: form, signal: AbortSignal.timeout(5 * 60_000) });
  const body = await res.json().catch(() => ({})) as { voice_id?: string; detail?: unknown };
  if (!res.ok || !body.voice_id) throw new Error(`ElevenLabs voice clone failed: ${res.status} ${JSON.stringify(body.detail ?? body)}`);
  state.elevenLabsVoiceId = body.voice_id; save(state);
  console.log(`ElevenLabs voice ${body.voice_id}. In the editor: Settings → Who speaks the script → ElevenLabs audio, and paste this voice ID.`);
}

async function main() {
  const [command, name, ...rest] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const flag = (n: string) => process.argv.find((a) => a.startsWith(`--${n}`));
  if (!command || !name) {
    console.log("Usage: pnpm twin create|consent|status|voice <name> …  (see packages/pipeline/src/twin-cli.ts)");
    process.exit(1);
  }
  if (command === "create") return create(name, rest[0] ?? "");
  if (command === "consent") return consent(name, flag("reroute")?.split("=")[1]);
  if (command === "status") return status(name, !!flag("wait"));
  if (command === "voice") return voice(name, rest);
  throw new Error(`Unknown command: ${command}`);
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith("twin-cli.ts")) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
