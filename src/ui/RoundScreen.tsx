import { useEffect, useMemo, useRef, useState } from "react";
import { ratingLog } from "../domain/rating";
import { type ScoreEdit, findMatch } from "../domain/shared";
import {
  MIN_PLAYERS,
  drawsRoundByRound,
  addMatchFromResting,
  addRound,
  canAddMatchFromResting,
  courtName,
  isRoundDone,
  pendingAdaptation,
  reshuffleRound,
  restingPlayers,
} from "../domain/tournament";
import type { Match, PlayerId } from "../domain/types";
import { gatheredWord, plural, useApp } from "./app-context";
import { Confirm } from "./Dialog";
import { Icon } from "./Icon";
import { PlayerDialog } from "./PlayerDialog";
import { RatingChange } from "./RatingChange";
import { ScoreSheet } from "./ScoreSheet";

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

function MatchCard({ match, ratingChanges, editable, canScore, waiting, onOpenScore, onPickPlayer }: MatchCardProps) {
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

interface RoundScreenProps {
  onOpenPlayers(): void;
  onOpenTable(): void;
}

export function RoundScreen({ onOpenPlayers, onOpenTable }: RoundScreenProps) {
  const { tournament, readOnly, canScore, room, apply, saveScore, replacedPairs, isWaiting, say, roundIndex: shown, showRound } = useApp();
  const [picked, setPicked] = useState<PlayerId | null>(null);
  // Матч помнится по составу и счёту на экране: пока окно открыто, раунд могли изменить с другого телефона.
  const [scoring, setScoring] = useState<Pick<ScoreEdit, "round" | "teams" | "was"> | null>(null);
  const [confirmingNext, setConfirmingNext] = useState(false);
  const strip = useRef<HTMLElement>(null);

  const mexicano = drawsRoundByRound(tournament.format);
  const last = tournament.rounds.length - 1;
  const round = tournament.rounds[shown];
  const editable = !readOnly;
  const resting = restingPlayers(tournament, shown);
  const unscored = round.matches.filter((match) => match.score === null).length;
  const unscoredTotal = tournament.rounds.flatMap((item) => item.matches).filter((match) => match.score === null).length;
  const activeCount = tournament.players.filter((player) => player.active).length;
  const roundDone = round.matches.length > 0 && unscored === 0;
  const adaptsAfter = pendingAdaptation(tournament, shown);
  // Расписание американо сыграно целиком: дальше смотрят итоги, а новый раунд добавляют по желанию.
  const finished = !mexicano && shown === last && tournament.rounds.every(isRoundDone);
  const scoredMatch = scoring === null ? undefined : findMatch(tournament, scoring.round, scoring.teams);
  const nameOf = (id: PlayerId) => tournament.players.find((player) => player.id === id)?.name ?? "";
  const ratingChanges = useMemo(() => ratingLog(tournament).byMatch, [tournament]);

  // Выбранный раунд остаётся на виду, когда раундов больше, чем помещается в ленту.
  useEffect(() => {
    const current = strip.current?.querySelector<HTMLElement>('[aria-current="true"]');
    const lane = strip.current;
    if (!current || !lane) return;
    lane.scrollLeft = current.offsetLeft - (lane.clientWidth - current.offsetWidth) / 2;
  }, [shown, tournament.rounds.length]);

  const matchGone = scoring !== null && !scoredMatch;
  useEffect(() => {
    if (!matchGone) return;
    setScoring(null);
    say("Состав этого матча изменился, счёт не сохранён.");
  }, [matchGone, say]);

  /** Новый раунд открывается с заголовка: кнопка перехода стоит внизу, и без прокрутки смена раунда незаметна. */
  function openRound(index: number) {
    showRound(index);
    window.scrollTo(0, 0);
  }

  function appendRound() {
    setConfirmingNext(false);
    const next = addRound(tournament, Math.random);
    apply(next, mexicano ? `Начат раунд ${next.rounds.length}.` : `Добавлен раунд ${next.rounds.length}.`);
    openRound(next.rounds.length - 1);
  }

  function seatResting() {
    const next = addMatchFromResting(tournament, shown, Math.random);
    const added = next.rounds[shown].matches.length - round.matches.length;
    apply(next, `Из отдыхающих ${gatheredWord(added)}.`);
  }

  // Главная кнопка экрана получает акцент, когда счёт раунда внесён и пора идти дальше.
  const nextClass = roundDone ? "btn btn--primary btn--grow" : "btn btn--grow";

  return (
    <section className="screen">
      <h2 className="title screen__title">
        Раунд {shown + 1}
        {/* В мексикано раунды добавляются по одному, и «из 1» читалось бы как «раунд всего один». */}
        {!mexicano && <span className="title__sub"> из {tournament.rounds.length}</span>}
      </h2>
      {tournament.rounds.length > 1 && (
        <nav className="rounds" aria-label="Раунды" ref={strip}>
          {tournament.rounds.map((item, index) => {
            const done = isRoundDone(item);
            return (
              <button
                type="button"
                key={index}
                className={done ? "rounds__item rounds__item--done" : "rounds__item"}
                aria-current={index === shown ? "true" : undefined}
                aria-label={done ? `Раунд ${index + 1}, счёт внесён` : `Раунд ${index + 1}`}
                onClick={() => showRound(index)}
              >
                {index + 1}
                {done && <Icon name="check" className="rounds__check" />}
              </button>
            );
          })}
        </nav>
      )}

      {adaptsAfter !== null && round.matches.length > 0 && (
        <p className="hint hint--lead">
          Пары ещё могут измениться: они подстроятся под счёт раунда&nbsp;{adaptsAfter + 1}.
        </p>
      )}

      {replacedPairs?.played === shown - 1 && (
        <p className="hint hint--lead">
          Пары подобраны заново по счёту раунда&nbsp;{shown}.{" "}
          <button type="button" className="hint__action" onClick={replacedPairs.restore}>
            Вернуть прежние
          </button>
        </p>
      )}

      {round.matches.length === 0 ? (
        <div className="empty">
          {activeCount < MIN_PLAYERS ? (
            <>
              <p>Для матча нужны четыре игрока, сейчас в игре {activeCount}.</p>
              {editable && (
                <button type="button" className="btn" onClick={onOpenPlayers}>
                  Добавить игроков
                </button>
              )}
            </>
          ) : (
            <>
              <p>В этом раунде пока нет матчей.</p>
              {editable && (
                <button type="button" className="btn btn--primary" onClick={seatResting}>
                  Собрать матчи
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="matches">
          {round.matches.map((match) => (
            <MatchCard
              key={`${shown}:${match.court}:${match.teams.flat().join("-")}`}
              match={match}
              ratingChanges={ratingChanges.get(match)}
              editable={editable}
              canScore={canScore}
              waiting={room?.offline === true && isWaiting(shown, match)}
              onOpenScore={() => setScoring({ round: shown, teams: match.teams, was: match.score })}
              onPickPlayer={setPicked}
            />
          ))}
        </div>
      )}
      {editable && unscored > 0 && <p className="hint">Нажмите на имя, чтобы поменять игроков местами.</p>}

      {resting.length > 0 && (
        <div className="resting">
          <h3 className="section-title">
            {/* В сыгранном раунде в список попадают и те, кто пришёл позже, поэтому он назван по факту. */}
            {roundDone ? "Не играли" : "Отдыхают"}
            <span className="section-title__count">{resting.length}</span>
          </h3>
          <div className="resting__list">
            {resting.map((player) =>
              // Выйти на корт можно только вместо игрока матча, в котором ещё нет счёта.
              editable && unscored > 0 ? (
                <button type="button" className="pl" key={player.id} onClick={() => setPicked(player.id)}>
                  <span className="pl__name">{player.name}</span>
                </button>
              ) : (
                <span className="pl pl--fixed" key={player.id}>
                  <span className="pl__name">{player.name}</span>
                </span>
              ),
            )}
          </div>
          {editable && round.matches.length > 0 && !roundDone && canAddMatchFromResting(tournament, shown) && (
            <button type="button" className="btn" onClick={seatResting}>
              <Icon name="plus" />
              Собрать матч из отдыхающих
            </button>
          )}
        </div>
      )}

      {editable && (
        <div className="round-actions">
          {unscored > 0 && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                apply(
                  reshuffleRound(tournament, shown, Math.random),
                  mexicano
                    ? `В матчах раунда ${shown + 1} без счёта пары составлены по-другому.`
                    : `Матчи раунда ${shown + 1} без счёта перемешаны.`,
                )
              }
            >
              <Icon name="shuffle" />
              Перемешать
            </button>
          )}
          {shown < last ? (
            <button type="button" className={nextClass} onClick={() => openRound(shown + 1)}>
              К раунду {shown + 2}
              <Icon name="arrow" />
            </button>
          ) : (
            <button
              type="button"
              className={finished ? "btn" : nextClass}
              disabled={activeCount < MIN_PLAYERS}
              onClick={() => (mexicano && unscoredTotal > 0 ? setConfirmingNext(true) : appendRound())}
            >
              {/* «Добавить раунд» стоит рядом с «Перемешать» или с итогами: со значком пара не помещается на узком экране. */}
              {mexicano && <Icon name="plus" />}
              {mexicano ? "Новый раунд" : "Добавить раунд"}
            </button>
          )}
          {finished && (
            <button type="button" className="btn btn--primary btn--grow" onClick={onOpenTable}>
              Итоги турнира
              <Icon name="arrow" />
            </button>
          )}
        </div>
      )}

      {picked && <PlayerDialog playerId={picked} onClose={() => setPicked(null)} />}
      {scoring !== null && scoredMatch && (
        <ScoreSheet
          court={courtName(tournament, scoredMatch.court)}
          note={`Раунд ${scoring.round + 1}`}
          teams={[scoredMatch.teams[0].map(nameOf), scoredMatch.teams[1].map(nameOf)]}
          score={scoring.was}
          onSave={(score) => {
            saveScore(scoring.round, scoring.teams, scoring.was, score);
            setScoring(null);
          }}
          onClose={() => setScoring(null)}
        />
      )}
      {confirmingNext && (
        <Confirm
          title="Начать новый раунд?"
          text={`Счёт не внесён в ${unscoredTotal} ${plural(unscoredTotal, ["матче", "матчах", "матчах"])}. Пары нового раунда составятся без ${plural(unscoredTotal, ["этого матча", "этих матчей", "этих матчей"])}, а счёт можно будет внести позже.`}
          cancelLabel="Сначала внести счёт"
          confirmLabel="Начать раунд"
          onCancel={() => setConfirmingNext(false)}
          onConfirm={appendRound}
        />
      )}
    </section>
  );
}
