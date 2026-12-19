import { useState } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Clapperboard } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { keys } from "@/lib/queries";
import { Button } from "@/components/ui/button";

/** Downloads a Meta ad's video into a project, or goes back to the one made from it earlier. */
export function EditAdButton({ adId }: { adId: string }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function open() {
    setBusy(true);
    try {
      const { projectId, existing } = await api.importMetaAd(adId);
      await client.invalidateQueries({ queryKey: keys.projects });
      if (!existing) toast.success("Ad opened in the Studio", { description: "The ad on Meta stays as it is." });
      navigate(`/studio/${projectId}`);
    } catch (err) {
      toast.error("Couldn't open this ad", { description: errorMessage(err) });
      setBusy(false);
    }
  }
  return (
    <Button size="sm" variant="secondary" loading={busy} onClick={() => void open()} title="Copies the ad's video from Meta into a new project. Nothing changes on Meta.">
      <Clapperboard /> {busy ? "Getting the video…" : "Edit this ad"}
    </Button>
  );
}
