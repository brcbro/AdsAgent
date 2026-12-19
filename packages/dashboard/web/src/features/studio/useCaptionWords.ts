import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { CaptionWord } from "@/lib/types";
// Shared with the renderer (it imports nothing), so lines break in the same places.
import { voiceKey } from "../../../../../core/src/captionLines";
import { useStudio } from "./studio-context";

const NONE: CaptionWord[] = [];

/** The caption words on screen: the hand-corrected ones when they belong to this voice, else the spoken ones. */
export function useCaptionWords(enabled = true) {
  const { project, draft, videoVersion } = useStudio();
  const query = useQuery({ queryKey: ["caption-preview", project.id, videoVersion], queryFn: () => api.captionPreview(project.id), enabled, retry: false });
  const spoken = query.data?.words ?? NONE;
  const voice = useMemo(() => voiceKey(spoken), [spoken]);
  const text = draft.draft?.captionText;
  const corrected = !!text && spoken.length > 0 && text.voice === voice;
  return { query, spoken, voice, corrected, outdated: !!text && spoken.length > 0 && !corrected, words: corrected ? text.words : spoken };
}
