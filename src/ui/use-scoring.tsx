import { useEffect, useState } from "react";
import { type ScoreEdit, findMatch } from "../domain/shared";
import { courtName, playsNonstop } from "../domain/tournament";
import type { Match, PlayerId } from "../domain/types";
import { useApp } from "./app-context";
import { ScoreSheet } from "./ScoreSheet";

/** Окно счёта выбранного матча: экран открывает его через `openScore` и показывает `scoreSheet`. */
export function useScoring() {
  const { tournament, saveScore, say } = useApp();
  // Матч помнится по составу и счёту на экране: пока окно открыто, матчи могли изменить с другого телефона.
  const [scoring, setScoring] = useState<Pick<ScoreEdit, "round" | "teams" | "was"> | null>(null);
  const match = scoring === null ? undefined : findMatch(tournament, scoring.round, scoring.teams);
  const nameOf = (id: PlayerId) => tournament.players.find((player) => player.id === id)?.name ?? "";

  const matchGone = scoring !== null && !match;
  useEffect(() => {
    if (!matchGone) return;
    setScoring(null);
    say("Состав этого матча изменился, счёт не сохранён.");
  }, [matchGone, say]);

  return {
    openScore: (round: number, target: Match) => setScoring({ round, teams: target.teams, was: target.score }),
    scoreSheet: scoring !== null && match && (
      <ScoreSheet
        court={courtName(tournament, match.court)}
        note={playsNonstop(tournament.format) ? undefined : `Раунд ${scoring.round + 1}`}
        teams={[match.teams[0].map(nameOf), match.teams[1].map(nameOf)]}
        score={scoring.was}
        onSave={(score) => {
          saveScore(scoring.round, scoring.teams, scoring.was, score);
          setScoring(null);
        }}
        onClose={() => setScoring(null)}
      />
    ),
  };
}
