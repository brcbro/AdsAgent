import fs from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { BrandSettings, DATA_DIR, DEFAULT_BRAND, ensureDir, type Brand } from "@ai-ads/core";
import { resolveFfmpegBin } from "./ffmpeg-render.js";
import { runMedia } from "./media-exec.js";

/** The brand kit shared by all projects: data/brand/brand.json and logo.png. */
export const BRAND_DIR = path.join(DATA_DIR, "brand");
const MAX_LOGO_WIDTH = 1600;

export function brandLogoFile(dir = BRAND_DIR): string { return path.join(dir, "logo.png"); }

/** Width and height from a PNG's header, or undefined when it is not a PNG. */
export function pngSize(png: Buffer): { width: number; height: number } | undefined {
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) return undefined;
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

export function loadBrand(dir = BRAND_DIR): Brand {
  let saved: Partial<Brand> = {};
  try { saved = JSON.parse(fs.readFileSync(path.join(dir, "brand.json"), "utf-8")) as Partial<Brand>; } catch { /* not set up yet */ }
  const parsed = BrandSettings.safeParse({ ...DEFAULT_BRAND, ...saved });
  const brand: Brand = parsed.success ? parsed.data : { ...DEFAULT_BRAND };
  const logo = brandLogoFile(dir);
  if (fs.existsSync(logo)) {
    const size = pngSize(fs.readFileSync(logo));
    if (size) brand.logo = { version: String(Math.round(fs.statSync(logo).mtimeMs)), ...size };
  }
  return brand;
}

export function saveBrand(input: unknown, dir = BRAND_DIR): Brand {
  const { logo: _logo, ...current } = loadBrand(dir);
  const next = BrandSettings.parse({ ...current, ...(input && typeof input === "object" ? input : {}) });
  ensureDir(dir);
  const file = path.join(dir, "brand.json");
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  return loadBrand(dir);
}

/** Stores a PNG, JPG, WebP or SVG logo as PNG, transparency kept. */
export async function saveLogo(data: Buffer, dir = BRAND_DIR): Promise<Brand> {
  ensureDir(dir);
  const raw = path.join(dir, `upload-${process.pid}-${Date.now()}`);
  const out = `${raw}.png`;
  const head = data.subarray(0, 1000).toString("utf8");
  try {
    if (/<svg[\s>]/i.test(head) || (/^\s*(﻿)?<\?xml/i.test(head) && /<svg[\s>]/i.test(data.toString("utf8")))) {
      fs.writeFileSync(out, new Resvg(data, { fitTo: { mode: "width", value: 1200 } }).render().asPng());
    } else if (isRaster(data)) {
      fs.writeFileSync(raw, data);
      await runMedia(resolveFfmpegBin(), ["-v", "error", "-y", "-i", raw, "-frames:v", "1", "-vf", `scale='min(${MAX_LOGO_WIDTH},iw)':-1,format=rgba`, out], { timeoutMs: 60_000 });
    } else throw new Error("not an image");
    if (!pngSize(fs.readFileSync(out))) throw new Error("not an image");
    fs.renameSync(out, brandLogoFile(dir));
  } catch {
    throw Object.assign(new Error("That file could not be read as a logo. Use a PNG, JPG, WebP or SVG image."), { status: 400 });
  } finally {
    fs.rmSync(raw, { force: true });
    fs.rmSync(out, { force: true });
  }
  return loadBrand(dir);
}

function isRaster(data: Buffer): boolean {
  return !!pngSize(data) || (data[0] === 0xff && data[1] === 0xd8)
    || (data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP");
}

export function removeLogo(dir = BRAND_DIR): Brand {
  fs.rmSync(brandLogoFile(dir), { force: true });
  return loadBrand(dir);
}
