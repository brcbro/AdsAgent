import { z } from "zod";
import { OVERLAY_FONTS, type Brand as BrandType, type Overlay as OverlayType } from "./overlayModel.js";

const Color = z.string().regex(/^#[0-9a-f]{6}$/i, "Use a colour like #4F46E5");
const ms = z.number().min(0).max(3_600_000);

export const Overlay: z.ZodType<OverlayType> = z.object({
  id: z.string().min(1).max(60),
  type: z.enum(["text", "logo", "cta", "endcard"]),
  timing: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("all") }),
    z.object({ mode: z.literal("range"), startMs: ms, endMs: ms }),
    z.object({ mode: z.literal("last"), ms }),
  ]),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  size: z.number().min(4).max(200),
  text: z.string().max(300).optional(),
  subtext: z.string().max(300).optional(),
  button: z.string().max(80).optional(),
  showLogo: z.boolean().optional(),
  color: Color.optional(),
  background: Color.optional(),
  accent: Color.optional(),
  font: z.enum(OVERLAY_FONTS).optional(),
});

export const DEFAULT_BRAND: BrandType = {
  name: "", primary: "#4F46E5", onPrimary: "#FFFFFF", background: "#0F172A", ctaText: "Jetzt mehr erfahren", font: "Arial",
};

export const BrandSettings = z.object({
  name: z.string().max(80),
  primary: Color,
  onPrimary: Color,
  background: Color,
  ctaText: z.string().max(80),
  font: z.enum(OVERLAY_FONTS),
});
