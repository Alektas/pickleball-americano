import { matchPlayers } from "../domain/history";
import { collectTotals } from "../domain/standings";
import {
  type DeactivationOutcome,
  courtName,
  deactivatePlayer,
  matchesInPlay,
  movablePlayers,
  playsNonstop,
  swapPlayers,
} from "../domain/tournament";
import type { Match, Player, PlayerId, Tournament } from "../domain/types";
import { matchesWord, redrawNote, useApp } from "./app-context";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";

interface Candidate {
  player: Player;
  note: string;
}

function unscoredMatchOf(tournament: Tournament, round: number, id: PlayerId): Match | undefined {
  return matchesInPlay(tournament, round).find((match) => match.score === null && matchPlayers(match).includes(id));
}

/** С кем игрока можно поменять местами: сначала отдыхающие с меньшим числом матчей, затем игроки на кортах. */
function swapCandidates(tournament: Tournament, round: number, id: PlayerId): Candidate[] {
  const own = unscoredMatchOf(tournament, round, id);
  const partner = own?.teams.find((team) => team.includes(id))?.find((other) => other !== id);
  const totals = collectTotals(tournament.players, tournament.rounds);
  const games = (player: Player) => totals.get(player.id)?.games ?? 0;
  const movable = movablePlayers(tournament, round);

  const resting: Candidate[] = [];
  const onCourt: Array<Candidate & { court: number }> = [];
  for (const player of tournament.players) {
    if (player.id === id || player.id === partner || !movable.has(player.id)) continue;
    const match = unscoredMatchOf(tournament, round, player.id);
    if (match) onCourt.push({ player, note: courtName(tournament, match.court), court: match.court });
    else if (own) resting.push({ player, note: `${playsNonstop(tournament.format) ? "ждёт" : "отдыхает"}, сыграно: ${matchesWord(games(player))}` });
  }
  resting.sort((x, y) => games(x.player) - games(y.player));
  onCourt.sort((x, y) => x.court - y.court);
  return [...resting, ...onCourt];
}

/** Что стало с местом игрока в раунде `round`, а в миксе — в идущем матче, после того как его убрали из игры в турнире `before`. */
export function describeDeactivation(
  before: Tournament,
  round: number,
  name: string,
  outcome: DeactivationOutcome,
): string {
  const nameOf = (id: PlayerId) => before.players.find((player) => player.id === id)?.name ?? "";
  const gone = `${name} больше не в игре.`;
  const redrawn = redrawNote(before, round);
  const nonstop = playsNonstop(before.format);
  switch (outcome.kind) {
    case "not-in-match":
      return gone + redrawn;
    case "substituted":
      // О пересоставленных следующих раундах здесь не говорится: сообщение и так длинное, а главное в нём — замена.
      return `${name} больше не в игре: ${nonstop ? "" : `в раунде ${round + 1} `}на замену выходит ${nameOf(outcome.by)} (${courtName(before, outcome.court)}).`;
    case "match-cancelled":
      return `${gone} Матч ${nonstop ? "" : `раунда ${round + 1} `}снят (${courtName(before, outcome.court)}): заменить некем.`;
  }
}

function describeStatus(tournament: Tournament, round: number, player: Player, match: Match | undefined): string {
  if (playsNonstop(tournament.format)) {
    if (!match) return tournament.stopped ? "Не на корте" : "Ждёт следующего матча";
    const court = courtName(tournament, match.court);
    return player.active ? court : `Не в игре, но стоит в матче: ${court}`;
  }
  if (!match) return `Раунд ${round + 1}, отдыхает`;
  const court = courtName(tournament, match.court);
  return player.active ? `Раунд ${round + 1}, ${court}` : `Не в игре, но стоит в раунде ${round + 1}: ${court}`;
}

export function PlayerDialog({ playerId, onClose }: { playerId: PlayerId; onClose(): void }) {
  const { tournament, apply, roundIndex } = useApp();
  const player = tournament.players.find((candidate) => candidate.id === playerId);
  if (!player) return null;

  const match = unscoredMatchOf(tournament, roundIndex, playerId);
  const candidates = swapCandidates(tournament, roundIndex, playerId);
  const nonstop = playsNonstop(tournament.format);

  function swapWith(other: Player) {
    apply(swapPlayers(tournament, roundIndex, playerId, other.id), `${player!.name} и ${other.name} поменялись местами.`);
    onClose();
  }

  function deactivate() {
    const result = deactivatePlayer(tournament, playerId, Math.random, roundIndex);
    apply(result.tournament, describeDeactivation(tournament, roundIndex, player!.name, result.outcome));
    onClose();
  }

  return (
    <Dialog title={player.name} note={describeStatus(tournament, roundIndex, player, match)} onClose={onClose}>
      {candidates.length > 0 ? (
        <>
          <h3 className="sheet__section">{nonstop ? "Поменять местами" : `Поменять местами в раунде ${roundIndex + 1}`}</h3>
          <ul className="option-list">
            {candidates.map((candidate) => (
              <li key={candidate.player.id}>
                <button type="button" className="option" onClick={() => swapWith(candidate.player)}>
                  <span className="option__name">{candidate.player.name}</span>
                  <span className="option__note">{candidate.note}</span>
                  <Icon name="chevron" />
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="sheet__text">
          {nonstop
            ? "Поменять местами не с кем: сейчас никто не играет."
            : "Поменять местами не с кем: у всех остальных игроков этого раунда счёт уже внесён."}
        </p>
      )}
      {player.active && (
        <div className="sheet__actions">
          <button type="button" className="btn btn--danger" onClick={deactivate}>
            Убрать из игры
          </button>
        </div>
      )}
    </Dialog>
  );
}
