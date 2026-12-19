import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { getPrefs } from "@/lib/prefs";
import { keys, useBroll, useRenderStatus, useStudioConfig } from "@/lib/queries";
import type { Project } from "@/lib/types";
import { useConfirm } from "@/components/ui/dialog";
import type { DraftApi } from "./useProjectDraft";
import { losesPresenter, needsNewRecording } from "./renderChanges";

export type RenderAction = "avatar" | "variants" | "apply";
type ActionCopy = { label: string; short: string; description: string };

/** The hooks a draft renders with "Create hook variants": its own hook plus the non-empty alternatives. */
export function hookCount(d: Pick<Project, "hookVariants"> | null | undefined): number {
  return 1 + (d?.hookVariants ?? []).filter((h) => h.trim()).length;
}

/** Button copy for the project's format; "variants" names how many videos it makes. */
export function actionCopy(action: RenderAction, voiceover: boolean, hooks = 1): ActionCopy {
  if (action === "apply") {
    return { label: "Update video", short: "Update", description: "Puts your edits into the finished video. Usually under a minute, no credits." };
  }
  if (action === "variants") {
    return {
      label: `Create all ${hooks} hook videos`,
      short: "Hook variants",
      description: `One video per hook — same body, different hook — rendered one after another (${hooks} × ${voiceover ? "ElevenLabs voiceover" : "HeyGen avatar video"}).`,
    };
  }
  return voiceover
    ? { label: "Create video", short: "Voiceover video", description: "ElevenLabs voice reads the script over B-roll the whole way; no presenter. Usually 1–2 min." }
    : { label: "Create video", short: "Avatar video", description: "HeyGen presenter speaks the script in its own voice (ElevenLabs V4); B-roll follows the hook. Usually 2–5 min." };
}

/*
 * The two render paths, why each is unavailable, which one is the sensible default, and the
 * spend confirmation that runs before anything that uses paid API credits.
 */
export function useRenderActions(project: Project | undefined, draft: DraftApi) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const broll = useBroll().data ?? [];
  const services = useStudioConfig().data?.services;
  const renderStatus = useRenderStatus().data;
  const [running, setRunning] = useState<RenderAction | "stop" | null>(null);
  // Set synchronously, so a second click or Ctrl+Enter during the spend confirm can't start a second render.
  const starting = useRef(false);

  const d = draft.draft;
  const otherRender = !!renderStatus?.rendering && renderStatus.projectId !== project?.id;
  const hasScript = !!d?.scriptDe?.trim();
  const hasAvatar = !!d?.avatar?.heygenAvatarId;
  const voiceover = d?.videoFormat === "broll_voiceover";
  const hooks = hookCount(d);
  // hasSourceClip was computed for the saved format; after switching format the saved source may not fit.
  const sourceFitsFormat = !!project?.hasSourceClip && (project.videoFormat ?? "avatar_broll") === (d?.videoFormat ?? "avatar_broll");

  const create = !project ? "Select a project"
    : project.imported ? "This is an imported video: there is no presenter or voice to create"
    : draft.busy ? "This project is rendering"
    : otherRender ? "Another video is rendering — wait for it to finish"
    : !voiceover && !hasAvatar ? "Choose a presenter first"
    : !hasScript ? "Write the script first"
    : !d?.fullAvatar && !broll.length ? "Add B-roll clips to the library first"
    : voiceover && services && !services.voice ? "ElevenLabs isn't configured — see Settings"
    : !voiceover && services && !services.avatar ? "HeyGen isn't configured — see Settings"
    : null;
  const reasons: Record<RenderAction, string | null> = {
    avatar: create,
    variants: create ?? (project?.variantOf ? "This is a hook variant — add hooks on the original project"
      : hooks < 2 ? "Add a second hook first"
      : null),
    apply: !project ? "Select a project"
      : draft.busy ? "This project is rendering"
      : otherRender ? "Another video is rendering — wait for it to finish"
      : !project.hasSourceClip ? `Create the ${voiceover ? "voiceover" : "avatar"} video first — Update video reuses its voice and footage`
      : !sourceFitsFormat && !voiceover ? "The saved source has no presenter — create an avatar video first"
      : null,
  };

  // New words or a new presenter need a new recording; "Update video" would silently keep the old voice.
  const record = needsNewRecording(project, d);
  const primary: RenderAction = project?.hasSourceClip && !reasons.apply && !record ? "apply" : "avatar";
  const copy = (action: RenderAction): ActionCopy => {
    const text = actionCopy(action, voiceover, hooks);
    return action === "avatar" && project?.hasSourceClip ? { ...text, label: "Record again" } : text;
  };

  async function confirmSpend(action: RenderAction): Promise<boolean> {
    const prefs = getPrefs();
    if (action === "apply") {
      if (!losesPresenter(project, draft.draft)) return true;
      return confirm({
        title: "Remove the presenter?",
        confirmLabel: "Remove presenter",
        tone: "danger",
        description: "The current video shows a presenter. The format is now \"B-roll + voiceover\", so this render replaces the presenter with B-roll and keeps the voice. The current video stays under Versions if it was saved there.",
      });
    }
    // Several paid renders at once are always confirmed, whatever the preference.
    if (action === "variants") {
      return confirm({
        title: `Create ${hooks} hook variants?`,
        confirmLabel: `Create ${hooks} videos`,
        description: (
          <>This makes <strong className="font-semibold text-fg">{hooks} videos</strong> — one per hook, same body — and renders them one after another.{" "}
            {voiceover
              ? <><strong className="font-semibold text-fg">This uses ElevenLabs credits for {hooks} voiceovers.</strong> Usually 1–2 minutes each.</>
              : <><strong className="font-semibold text-fg">This uses paid HeyGen credits for {hooks} avatar videos.</strong> Usually 2–5 minutes each.</>}
            {" "}The variants appear in the project list as "{d?.title} · Hook B" and so on.</>
        ),
      });
    }
    if (!prefs.confirmSpend && !d?.edit && !d?.captionText) return true;
    const cutsNote = d?.edit ? "You edited the cuts by hand. They are kept only if the new voice has the same length; otherwise they are planned again. " : null;
    const captionNote = d?.captionText ? "Your caption corrections belong to the current voice and are dropped when the voice changes. " : null;
    if (voiceover) {
      return confirm({
        title: "Create voiceover video?",
        confirmLabel: "Create voiceover video",
        description: <>{cutsNote}{captionNote}ElevenLabs reads your script over B-roll; there is no presenter. <strong className="font-semibold text-fg">This uses ElevenLabs credits</strong> unless the same script was voiced before. Usually 1–2 minutes.</>,
      });
    }
    return confirm({
      title: "Create avatar video?",
      confirmLabel: "Create avatar video",
      description: (
        <>{cutsNote}{captionNote}HeyGen generates the presenter and the audio, speaking your script in <strong className="font-semibold text-fg">{d?.avatar?.voiceName ? `the voice ${d.avatar.voiceName}` : "the avatar's own voice"}</strong> with ElevenLabs V4. <strong className="font-semibold text-fg">This uses paid HeyGen credits.</strong> Rendering usually takes 2–5 minutes.</>
      ),
    });
  }

  async function run(action: RenderAction) {
    if (!project || reasons[action] || running || starting.current) return;
    const meta = draft.merged();
    if (!meta) return;
    starting.current = true;
    try {
      if (!(await confirmSpend(action))) return;
      setRunning(action);
      await start(action, meta);
    } finally {
      starting.current = false;
    }
  }

  async function start(action: RenderAction, meta: Project) {
    if (!project) return;
    try {
      await (action === "avatar" ? api.sendAvatar(project.id, meta)
        : action === "variants" ? api.createVariants(project.id, meta)
        : api.applyEdits(project.id, meta));
      draft.markSubmitted();
      client.setQueryData<Project>(keys.project(project.id), (p) => (p ? { ...p, ...draft.draft, status: action === "apply" ? "rendering" : "generating" } : p));
      toast.success(action === "apply" ? "Applying edits" : action === "variants" ? `${hooks} hook variants started` : `${copy("avatar").short} started`, {
        description: action === "apply" ? "Reusing the saved voice and footage."
          : action === "variants" ? "They render one after another and appear in the project list."
          : `Usually takes ${voiceover ? "1–2" : "2–5"} minutes. You can keep working on other projects.`,
      });
      void client.invalidateQueries({ queryKey: keys.renderStatus });
      void client.invalidateQueries({ queryKey: keys.projects });
    } catch (err) {
      toast.error(`Couldn't start: ${copy(action).short.toLowerCase()}`, { description: errorMessage(err) });
    } finally {
      setRunning(null);
    }
  }

  async function stop() {
    if (!project) return;
    const ok = await confirm({
      title: "Stop this render?",
      description: "Any saved avatar clip and finished video stay available. HeyGen requests already submitted can still complete and incur charges.",
      confirmLabel: "Stop render",
      tone: "danger",
    });
    if (!ok) return;
    setRunning("stop");
    try {
      await api.cancelRender(project.id);
      toast.success("Render stopped");
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.project(project.id) }),
        client.invalidateQueries({ queryKey: keys.renderStatus }),
        client.invalidateQueries({ queryKey: keys.projects }),
      ]);
    } catch (err) {
      toast.error("Couldn't stop the render", { description: errorMessage(err) });
    } finally {
      setRunning(null);
    }
  }

  return { reasons, primary, run, stop, running, copy };
}

export type RenderActions = ReturnType<typeof useRenderActions>;
