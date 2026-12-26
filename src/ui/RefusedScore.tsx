import { type Score, type ScoreEdit, findMatch } from "../domain/shared";
import { courtName, playsNonstop } from "../domain/tournament";
import type { Tournament } from "../domain/types";
import type { Refusal } from "../net/room-client";
import { Confirm, Dialog } from "./Dialog";

const points = (score: NonNullable<Score>) => `${score[0]}:${score[1]}`;

interface RefusedScoreProps {
  tournament: Tournament;
  edit: ScoreEdit;
  refusal: Refusal;
  onSettle(replace: boolean): void;
}

/** Счёт, который сервер не принял: чужой счёт того же матча не затирается без вопроса. */
export function RefusedScore({ tournament, edit, refusal, onSettle }: RefusedScoreProps) {
  const nameOf = (id: string) => tournament.players.find((player) => player.id === id)?.name ?? "игрок не в списке";
  const pairs = edit.teams.map((team) => team.map(nameOf).join(" и ")).join(" — ");
  const match = findMatch(tournament, edit.round, edit.teams);
  const nonstop = playsNonstop(tournament.format);
  const place = [nonstop ? "" : `Раунд ${edit.round + 1}`, match ? courtName(tournament, match.court) : ""].filter(Boolean).join(", ");

  if (refusal.kind === "no-match") {
    return (
      <Dialog title={edit.score ? `Счёт ${points(edit.score)} не внесён` : "Счёт не стёрт"} note={place || undefined} onClose={() => onSettle(false)}>
        <p className="sheet__text">
          {nonstop ? `Матча «${pairs}» больше нет: его состав изменили.` : `Состав раунда изменился, и матча «${pairs}» в нём больше нет.`}
        </p>
        <div className="sheet__actions">
          <button type="button" className="btn btn--primary" onClick={() => onSettle(false)}>
            Понятно
          </button>
        </div>
      </Dialog>
    );
  }

  const { current } = refusal;
  const mine = edit.score;
  const text = current
    ? mine
      ? `${pairs}: на другом телефоне внесли ${points(current)}, а здесь ${points(mine)}.`
      : `${pairs}: пока вы стирали счёт, на другом телефоне внесли ${points(current)}.`
    : `${pairs}: пока вы исправляли счёт, на другом телефоне его стёрли.`;
  return (
    <Confirm
      title={current ? "Счёт уже внесён" : "Счёт стёрли"}
      note={place}
      text={text}
      confirmLabel={mine ? (current ? `Заменить на ${points(mine)}` : `Внести ${points(mine)}`) : "Стереть счёт"}
      cancelLabel={current ? `Оставить ${points(current)}` : "Оставить без счёта"}
      equal
      onConfirm={() => onSettle(true)}
      onCancel={() => onSettle(false)}
    />
  );
}
