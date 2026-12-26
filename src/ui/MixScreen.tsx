import { useMemo, useState } from "react";
import { canGather, freePlayers, gatheredSince, liveMatches, newestMatches, openCourts, resumeDrawing, stopDrawing, waitsFor } from "../domain/mix";
import { ratingLog } from "../domain/rating";
import { MIN_PLAYERS, addMatchFromResting, courtName, reshuffleRound } from "../domain/tournament";
import type { Match, PlayerId } from "../domain/types";
import { courtNames, gatheredNote, useApp } from "./app-context";
import { Icon } from "./Icon";
import { MatchCard } from "./MatchCard";
import { PlayerDialog } from "./PlayerDialog";
import { useScoring } from "./use-scoring";

interface MixScreenProps {
  onOpenPlayers(): void;
  onOpenTable(): void;
}

/** Микс без раундов: матчи, которые идут сейчас, те, кто ждёт следующего, и всё сыгранное. */
export function MixScreen({ onOpenPlayers, onOpenTable }: MixScreenProps) {
  const { tournament, readOnly, canScore, room, apply, isWaiting, roundIndex } = useApp();
  const { openScore, scoreSheet } = useScoring();
  const [picked, setPicked] = useState<PlayerId | null>(null);
  const [tab, setTab] = useState<"now" | "played">("now");

  const editable = !readOnly;
  const live = liveMatches(tournament);
  const played = tournament.rounds.flatMap(({ matches }) => matches).filter((match) => !live.includes(match));
  const free = freePlayers(tournament);
  const newest = newestMatches(tournament);
  const waits = waitsFor(tournament);
  const emptyCourts = openCourts(tournament);
  const activeCount = tournament.players.filter((player) => player.active).length;
  const ratingChanges = useMemo(() => ratingLog(tournament).byMatch, [tournament]);
  // Счёт первого матча могли стереть: сыгранного снова нет, и показывать пустой список незачем.
  const shown = played.length === 0 ? "now" : tab;

  function gather() {
    const next = addMatchFromResting(tournament, roundIndex, Math.random);
    apply(next, gatheredNote(tournament, gatheredSince(tournament, next)));
  }

  function shuffle() {
    const courts = newest.map((match) => match.court);
    apply(reshuffleRound(tournament, roundIndex, Math.random), `Пары составлены по-другому: ${courtNames(tournament, courts)}.`);
  }

  function card(match: Match) {
    const round = tournament.rounds.findIndex(({ matches }) => matches.includes(match));
    return (
      <MatchCard
        key={`${round}:${match.court}:${match.teams.flat().join("-")}`}
        match={match}
        ratingChanges={ratingChanges.get(match)}
        editable={editable && live.includes(match)}
        canScore={canScore}
        waiting={room?.offline === true && isWaiting(round, match)}
        onOpenScore={() => openScore(round, match)}
        onPickPlayer={setPicked}
      />
    );
  }

  /** Свободный корт стоит в списке на своём месте и говорит, чего ждут следующие матчи. */
  const emptyCourt = waits && (
    <article className="match match--empty">
      <h3 className="match__court">{courtNames(tournament, emptyCourts)}</h3>
      <p>
        Следующие матчи соберутся, когда {waits === "all" ? "доиграют остальные корты" : "доиграет ещё один корт"}: тогда
        пары получатся новыми.
      </p>
      {editable && canGather(tournament) && (
        <button type="button" className="btn" onClick={gather}>
          Не ждать и собрать матч
        </button>
      )}
    </article>
  );
  const before = emptyCourt ? live.filter((match) => match.court < emptyCourts[0]) : live;

  function nothingLive() {
    if (tournament.stopped && played.length > 0) {
      return (
        <>
          <p>Все матчи сыграны, новые больше не собираются.</p>
          <button type="button" className="btn btn--primary" onClick={onOpenTable}>
            Итоги турнира
            <Icon name="arrow" />
          </button>
          {editable && resumeButton}
        </>
      );
    }
    if (activeCount < MIN_PLAYERS) {
      return (
        <>
          <p>Для матча нужны четыре игрока, сейчас в игре {activeCount}.</p>
          {editable && (
            <button type="button" className="btn" onClick={onOpenPlayers}>
              Добавить игроков
            </button>
          )}
        </>
      );
    }
    return (
      <>
        <p>Сейчас никто не играет.</p>
        {editable && (tournament.stopped ? resumeButton : (
          <button type="button" className="btn btn--primary" onClick={gather}>
            Собрать матчи
          </button>
        ))}
      </>
    );
  }

  const resumeButton = (
    <button
      type="button"
      className="btn"
      onClick={() => {
        const next = resumeDrawing(tournament);
        apply(next, gatheredNote(tournament, gatheredSince(tournament, next)) || "Матчи снова собираются.");
      }}
    >
      Снова собирать матчи
    </button>
  );

  return (
    <section className="screen">
      <h2 className="title screen__title">Матчи</h2>
      {played.length > 0 && (
        <div className="segmented segmented--lead" role="group" aria-label="Какие матчи показать">
          <button type="button" aria-pressed={shown === "now"} onClick={() => setTab("now")}>
            Сейчас
          </button>
          <button type="button" aria-pressed={shown === "played"} onClick={() => setTab("played")}>
            Сыграно: {played.length}
          </button>
        </div>
      )}

      {shown === "played" ? (
        <div className="matches">{[...played].reverse().map(card)}</div>
      ) : live.length === 0 ? (
        <div className="empty">{nothingLive()}</div>
      ) : (
        <>
          {room?.offline && room.pending > 0 && (
            <p className="hint hint--lead">Нет связи: новые матчи ещё могут измениться, когда счёт отправится.</p>
          )}
          <div className="matches">
            {before.map(card)}
            {emptyCourt}
            {live.filter((match) => !before.includes(match)).map(card)}
          </div>
          {editable && <p className="hint">Нажмите на имя, чтобы поменять игроков местами.</p>}

          {free.length > 0 && (
            <div className="resting">
              <h3 className="section-title">
                {tournament.stopped ? "Не на корте" : "Ждут следующего матча"}
                <span className="section-title__count">{free.length}</span>
              </h3>
              <div className="resting__list">
                {free.map((player) =>
                  editable ? (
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
            </div>
          )}

          {tournament.stopped && <p className="hint">Новые матчи больше не собираются, осталось доиграть эти.</p>}
          {editable && (
            <div className="round-actions round-actions--ordered">
              {newest.length > 0 && (
                <button type="button" className="btn" onClick={shuffle}>
                  <Icon name="shuffle" />
                  Перемешать новые матчи
                </button>
              )}
              {tournament.stopped ? (
                resumeButton
              ) : (
                <button
                  type="button"
                  className="btn"
                  onClick={() => apply(stopDrawing(tournament), "Новые матчи больше не собираются, начатые можно доиграть.")}
                >
                  Больше не собирать матчи
                </button>
              )}
            </div>
          )}
        </>
      )}

      {picked && <PlayerDialog playerId={picked} onClose={() => setPicked(null)} />}
      {scoreSheet}
    </section>
  );
}
