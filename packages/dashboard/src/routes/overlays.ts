import fs from "node:fs";
import express from "express";
import { OverlaySchema } from "@ai-ads/core";
import { brandLogoFile, drawOverlay, loadBrand, removeLogo, saveBrand, saveLogo } from "@ai-ads/pipeline";
import { asyncHandler, rejectCrossSite } from "../http.js";

/** Overlay pictures for the player, and the brand kit (logo, colours, button text) they start from. */
export function registerOverlayRoutes(app: express.Express): void {
  /** The picture the renderer would draw. `o` is the overlay as JSON; its place and time do not matter here. */
  app.get("/api/overlays/image", rejectCrossSite, (req, res) => {
    let input: unknown;
    try { input = JSON.parse(String(req.query.o ?? "")); } catch { return res.status(400).json({ error: "Invalid overlay" }); }
    const parsed = OverlaySchema.safeParse({ ...(input as object), id: "preview", timing: { mode: "all" }, x: 50, y: 50 });
    if (!parsed.success) return res.status(400).json({ error: "Invalid overlay", details: parsed.error.issues });
    const logo = brandLogoFile();
    const png = drawOverlay(parsed.data, String(req.query.aspect ?? ""), fs.existsSync(logo) ? fs.readFileSync(logo) : undefined);
    if (!png) return res.status(404).json({ error: "Nothing to draw" });
    // Checked again on every load (it is quick to draw), so an app update never leaves an old look in the preview.
    res.setHeader("Cache-Control", "private, no-cache");
    res.type("png").send(png);
  });

  app.get("/api/brand", (_req, res) => { res.json(loadBrand()); });
  app.put("/api/brand", (req, res) => { res.json(saveBrand(req.body)); });
  app.get("/api/brand/logo", (_req, res) => {
    const file = brandLogoFile();
    if (!fs.existsSync(file)) return res.status(404).end();
    res.sendFile(file);
  });
  app.put("/api/brand/logo", express.raw({ type: () => true, limit: "10mb" }), asyncHandler(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) { res.status(400).json({ error: "The uploaded file is empty" }); return; }
    res.json(await saveLogo(req.body));
  }));
  app.delete("/api/brand/logo", (_req, res) => { res.json(removeLogo()); });
}
