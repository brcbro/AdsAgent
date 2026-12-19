import type { AspectRatio } from "@/lib/types";
import { overlayFrame } from "../../../../../core/src/overlayModel";

export const ASPECT_OPTIONS: Array<{ value: AspectRatio; label: string; title: string }> = [
  { value: "9:16", label: "9:16", title: "Vertical — Reels, TikTok, Stories" },
  { value: "4:5", label: "4:5", title: "Portrait — Meta feed" },
  { value: "1:1", label: "1:1", title: "Square — Meta feed" },
  { value: "16:9", label: "16:9", title: "Horizontal — YouTube" },
];

export function aspectRatioOf(aspect: AspectRatio | undefined): number {
  const { width, height } = overlayFrame(aspect);
  return width / height;
}

export const aspectCss = (aspect: AspectRatio | undefined) => { const f = overlayFrame(aspect); return `${f.width} / ${f.height}`; };
