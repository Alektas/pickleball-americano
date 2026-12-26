import { courtName } from "../domain/tournament";
import type { Match, PlayerId } from "../domain/types";
import { useApp } from "./app-context";
import { RatingChange } from "./RatingChange";

type Side = 0 | 1;

/** Имя с длинным словом набирается мельче: «Александр» и «Константин» помещаются в плитку игрока целиком. */
const plClass = (name: string, modifiers: string) =>
  `pl${modifiers}${name.split(/\s+/).some((word) => word.length > 8) ? " pl--long" : ""}`;

function winnerOf(score: Match["score"]): Side | null {
  if (score === null || score[0] === score[1]) return null;
  return score[0] > score[1] ? 0 : 1;
}

interface MatchCardProps {
  match: Match;
  /** Как матч изменил рейтинг каждого игрока; у матча без счёта изменений нет. */
  ratingChanges: Map<PlayerId, number> | undefined;
  editable: boolean;
  canScore: boolean;
  /** Счёт внесён без связи и ещё не ушёл на сервер. */
  waiting: boolean;
  onOpenScore(): void;
  onPickPlayer(id: PlayerId): void;
}

export function MatchCard({ match, ratingChanges, editable, canScore, waiting, onOpenScore, onPickPlayer }: MatchCardProps) {
  const { tournament } = useApp();
  const court = courtName(tournament, match.court);
  const winner = winnerOf(match.score);
  const lineupOpen = editable && match.score === null;
  const playerOf = (id: PlayerId) => tournament.players.find((player) => player.id === id);

  function side(index: Side) {
    const result = winner === null ? "" : winner === index ? " side--won" : " side--lost";
    return (
      <div className={`side${index === 1 ? " side--right" : ""}${result}`}>
        {match.teams[index].map((id) => {
          const player = playerOf(id);
          // Выбывший остаётся в матче без счёта, если раунд пропустили: зачёркнутое имя просит замены.
          const gone = match.score === null && player?.active === false;
          const change = ratingChanges?.get(id);
          const rated = change === undefined ? "" : " pl--rated";
          const className = plClass(
            player?.name ?? "",
            `${lineupOpen ? "" : " pl--fixed"}${gone ? " pl--out" : ""}${rated}`,
          );
          return lineupOpen ? (
            <button type="button" className={className} key={id} onClick={() => onPickPlayer(id)}>
              <span className="pl__name">{player?.name}</span>
            </button>
          ) : (
            <span className={className} key={id}>
              <span className="pl__name">{player?.name}</span>
              {change !== undefined && (
                <span className="pl__change">
                  <span className="visually-hidden">рейтинг </span>
                  <RatingChange value={change} className="pl__figure" />
                </span>
              )}
            </span>
          );
        })}
      </div>
    );
  }

  function score() {
    if (match.score === null) {
      return canScore ? (
        <button type="button" className="scorebox scorebox--empty" aria-label={`Внести счёт: ${court}`} onClick={onOpenScore}>
          Внести
          <br />
          счёт
        </button>
      ) : (
        <div className="scorebox" role="img" aria-label="Счёт не внесён">
          <span className="scorebox__n scorebox__n--blank">–</span>
          <span className="scorebox__n scorebox__n--blank">–</span>
        </div>
      );
    }
    const digits = match.score.map((value, index) => {
      const result = winner === null ? "" : winner === index ? " scorebox__n--won" : " scorebox__n--lost";
      return (
        <span className={`scorebox__n${result}`} key={index}>
          {value}
        </span>
      );
    });
    const label = `Счёт ${match.score[0]}:${match.score[1]}`;
    return canScore ? (
      <button type="button" className="scorebox" aria-label={`${label}, изменить: ${court}`} onClick={onOpenScore}>
        {digits}
      </button>
    ) : (
      <div className="scorebox" role="img" aria-label={label}>
        {digits}
      </div>
    );
  }

  return (
    <article className="match">
      <h3 className="match__court">
        {court}
        {waiting && <span className="match__waiting"> · счёт не отправлен</span>}
      </h3>
      <div className="match__body">
        {side(0)}
        {score()}
        {side(1)}
      </div>
    </article>
  );
}
