import type { Brand, Overlay } from "../../../../../core/src/overlayModel";
import type { AspectRatio } from "@/lib/types";

export type { Brand, Overlay, OverlayFont, OverlayTiming } from "../../../../../core/src/overlayModel";
export { OVERLAY_FONTS, overlayOpacity, overlayOrder, overlaySpan } from "../../../../../core/src/overlayModel";

export const OVERLAY_LABEL: Record<Overlay["type"], string> = { text: "Text", logo: "Logo", cta: "Button", endcard: "End card" };

/** A new overlay with the brand's colours, placed clear of Meta's own buttons and the captions. */
export function newOverlay(type: Overlay["type"], brand: Brand, atMs: number): Overlay {
  const id = `o_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const start = Math.round(atMs);
  switch (type) {
    case "text": return { id, type, timing: { mode: "range", startMs: start, endMs: start + 3000 }, x: 50, y: 22, size: 72, text: "Dein Text", color: "#FFFFFF", font: brand.font };
    case "logo": return { id, type, timing: { mode: "all" }, x: 18, y: 18, size: 22 };
    case "cta": return { id, type, timing: { mode: "last", ms: 4000 }, x: 50, y: 58, size: 52, text: brand.ctaText || "Jetzt mehr erfahren", color: brand.onPrimary, background: brand.primary, font: brand.font };
    case "endcard": return {
      id, type, timing: { mode: "last", ms: 3000 }, x: 50, y: 50, size: 88, text: brand.name || "Bereit für den nächsten Schritt?", subtext: "",
      button: brand.ctaText, showLogo: !!brand.logo, color: "#FFFFFF", background: brand.background, accent: brand.primary, font: brand.font,
    };
  }
}

/** The picture of an overlay. Place and time are left out, so moving it does not load it again. */
export function overlayImageUrl(o: Overlay, aspect: AspectRatio | undefined, brand: Brand | undefined): string {
  const { id: _id, timing: _t, x: _x, y: _y, ...look } = o;
  const logo = o.type === "logo" || o.showLogo ? `&logo=${brand?.logo?.version ?? "none"}` : "";
  return `/api/overlays/image?aspect=${encodeURIComponent(aspect ?? "16:9")}${logo}&o=${encodeURIComponent(JSON.stringify(look))}`;
}

/** Nothing is drawn for an empty text or a logo that is not uploaded. */
export function isDrawable(o: Overlay, brand: Brand | undefined): boolean {
  return o.type === "endcard" || (o.type === "logo" ? !!brand?.logo : !!o.text?.trim());
}

export function describeTiming(t: Overlay["timing"]): string {
  const s = (ms: number) => `${Math.round(ms / 100) / 10}s`;
  return t.mode === "all" ? "Whole video" : t.mode === "last" ? `Last ${s(t.ms)}` : `${s(t.startMs)} – ${s(t.endMs)}`;
}
