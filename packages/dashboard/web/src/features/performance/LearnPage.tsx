import { useNavigate } from "react-router";
import { AskSection } from "./AskSection";
import { BriefingsSection } from "./BriefingsSection";
import { PatternsSection } from "./PatternsSection";
import { ScriptSuggestions } from "./ScriptSuggestions";
import { DoneActionsSection } from "./TodaySection";
import { useFilters, useScoreMap } from "./data";
import type { PageProps } from "./PerformancePage";

/** From numbers to the next ad: questions, what works, what your changes did, and new scripts. */
export function LearnPage({ overview: d, onRunTeardowns }: PageProps) {
  const navigate = useNavigate();
  const { adPath } = useFilters();
  const scores = useScoreMap(d.leaderboard);
  return (
    <div className="-mt-8">
      {!!d.leaderboard.length && (
        <AskSection llmConfigured={d.teardown.llmConfigured} changesReady={d.changes.ready} focus={null} onClearFocus={() => {}} adName={(id) => scores.get(id)?.ad.name} onOpenAd={(id) => navigate(adPath(id))} />
      )}
      <PatternsSection teardown={d.teardown} onRun={onRunTeardowns} />
      <DoneActionsSection done={d.doneActions} />
      <ScriptSuggestions llmConfigured={d.teardown.llmConfigured} winners={d.leaderboard.filter((r) => r.isWinner).length} />
      <BriefingsSection llmConfigured={d.teardown.llmConfigured} />
    </div>
  );
}
