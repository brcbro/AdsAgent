import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { Resvg } from "@resvg/resvg-js";
import { OverlaySchema, overlayFades, overlayOpacity, overlayOrder, overlaySpan, type Overlay } from "@ai-ads/core";
import { brandLogoFile, loadBrand, pngSize, removeLogo, saveBrand, saveLogo } from "./brand.js";
import { checkOverlays, drawOverlay, prepareOverlays, wrapText } from "./overlay-image.js";

const base = { id: "a", timing: { mode: "all" as const }, x: 50, y: 50, size: 60 };
const svg = (w = 400, h = 100) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w / 2}" height="${h}" fill="red"/></svg>`);
const logoPng = new Resvg(svg()).render().asPng();
function tmp(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "overlays-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("overlay times follow the length of the video", () => {
  assert.deepEqual(overlaySpan({ mode: "all" }, 9000), { startMs: 0, endMs: 9000 });
  assert.deepEqual(overlaySpan({ mode: "last", ms: 3000 }, 9000), { startMs: 6000, endMs: 9000 });
  assert.deepEqual(overlaySpan({ mode: "last", ms: 30_000 }, 9000), { startMs: 0, endMs: 9000 });
  assert.deepEqual(overlaySpan({ mode: "range", startMs: 8000, endMs: 12_000 }, 9000), { startMs: 8000, endMs: 9000 });
  assert.equal(overlaySpan({ mode: "range", startMs: 9500, endMs: 12_000 }, 9000), null);
});

test("overlays fade in and out, but not at the first or last frame", () => {
  const range = { mode: "range" as const, startMs: 1000, endMs: 3000 };
  assert.deepEqual([900, 1100, 2000, 2900, 3000].map((ms) => overlayOpacity(range, 9000, ms)), [0, 0.5, 1, 0.5, 0]);
  assert.equal(overlayOpacity({ mode: "all" }, 9000, 0), 1);
  assert.equal(overlayOpacity({ mode: "last", ms: 3000 }, 9000, 9000), 1);
  assert.deepEqual(overlayFades({ startMs: 0, endMs: 9000 }, 9000), { inMs: 0, outMs: 0 });
});

test("text wraps between words and keeps the user's own line ends", () => {
  assert.deepEqual(wrapText("aa bb cc\ndd", 5, (s) => s.length), ["aa bb", "cc", "dd"]);
  assert.deepEqual(wrapText("superlang x", 4, (s) => s.length), ["superlang", "x"]);
});

test("pictures are sized to their content; an end card fills the frame", () => {
  const size = (o: Partial<Overlay>, aspect = "9:16") => pngSize(drawOverlay({ ...base, type: "text", ...o }, aspect, logoPng)!)!;
  const short = size({ text: "Hallo" });
  assert.ok(short.width > 100 && short.width < 300 && short.height < 120, JSON.stringify(short));
  assert.ok(size({ text: "Ein ziemlich langer Satz, der niemals in eine einzige Zeile passt & <umbricht>" }).height > short.height * 1.8);
  assert.ok(size({ type: "cta", text: "Los" }).width < size({ type: "cta", text: "Jetzt mehr erfahren" }).width);
  const wide = (font: Overlay["font"]) => size({ text: "Hamburg", font }).width;
  assert.ok(wide("Arial Black") > wide("Arial") && wide("Impact") < wide("Arial"), "each font is really used");
  assert.deepEqual(size({ type: "logo", size: 50 }), { width: 540, height: 135 });
  assert.deepEqual(size({ type: "endcard", text: "Fertig" }), { width: 1080, height: 1920 });
  assert.deepEqual(size({ type: "endcard" }, "16:9"), { width: 1920, height: 1080 });
  assert.equal(drawOverlay({ ...base, type: "text", text: "  " }, "9:16"), null);
  assert.equal(drawOverlay({ ...base, type: "logo" }, "9:16"), null);
});

test("end cards are drawn last, and only overlays inside the video are written", (t) => {
  const dir = tmp(t);
  const overlays: Overlay[] = [
    { ...base, id: "end", type: "endcard", text: "Ende", timing: { mode: "last", ms: 2000 }, x: 10 },
    { ...base, id: "t", type: "text", text: "Hi", x: 20, y: 30 },
    { ...base, id: "late", type: "text", text: "Zu spät", timing: { mode: "range", startMs: 20_000, endMs: 22_000 } },
  ];
  assert.deepEqual(overlayOrder(overlays).map((o) => o.id), ["t", "late", "end"]);
  const out = prepareOverlays({ overlays, aspectRatio: "9:16" }, 9000, dir, path.join(dir, "none.png"));
  assert.deepEqual(out.map((o) => [o.startMs, o.endMs, o.x, o.y]), [[0, 9000, 20, 30], [7000, 9000, 50, 50]]);
  for (const o of out) assert.ok(pngSize(fs.readFileSync(o.file)));
});

test("overlay text passes the claim check, and a logo overlay needs a logo", (t) => {
  const missing = path.join(tmp(t), "logo.png");
  assert.throws(() => checkOverlays({ overlays: [{ ...base, type: "endcard", text: "Los", subtext: "Garantiert" }] }, missing), /^Error: Overlay text: .*Garantiert/);
  assert.throws(() => checkOverlays({ overlays: [{ ...base, type: "logo" }] }, missing), /no logo is uploaded/);
  checkOverlays({ overlays: [{ ...base, type: "text", text: "Jetzt starten" }] }, missing);
  checkOverlays({}, missing);
});

test("colours that are not plain hex never reach the drawing", () => {
  assert.equal(OverlaySchema.safeParse({ ...base, type: "text", color: '#fff"/><image' }).success, false);
  assert.equal(OverlaySchema.safeParse({ ...base, type: "text", font: "Comic" }).success, false);
});

test("the brand kit keeps settings and stores any logo as PNG", async (t) => {
  const dir = tmp(t);
  assert.equal(loadBrand(dir).logo, undefined);
  assert.equal(saveBrand({ primary: "#112233", logo: { version: "x" } }, dir).primary, "#112233");
  assert.equal(saveBrand({ name: "Firma" }, dir).primary, "#112233");
  assert.throws(() => saveBrand({ primary: "red" }, dir));
  assert.deepEqual([(await saveLogo(svg(), dir)).logo?.width, loadBrand(dir).logo?.height], [1200, 300]);
  const raster = await saveLogo(logoPng, dir);
  assert.deepEqual([raster.logo?.width, raster.logo?.height, raster.name], [400, 100, "Firma"]);
  await assert.rejects(saveLogo(Buffer.from("hello"), dir), /could not be read as a logo/);
  assert.ok(fs.existsSync(brandLogoFile(dir)), "a bad upload keeps the old logo");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["brand.json", "logo.png"]);
  assert.equal(removeLogo(dir).logo, undefined);
});
