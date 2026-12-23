import { encodeShare } from "../domain/codec";
import { useRef, useState } from "react";
import { openRounds, resizeCourts, seatResting, updateSettings } from "../domain/tournament";
import { arrivalNote, plural, useApp } from "./app-context";
import { Confirm, Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { type QrImage, qrImage } from "./qr";
import { formats } from "./Setup";

const MAX_COURTS = 20;

interface SettingsScreenProps {
  onNewTournament(): void;
  onTakeOver(): void;
}

function CourtsFields() {
  const { tournament, apply, roundIndex } = useApp();
  const courts = tournament.courts;
  const round = roundIndex + 1;

  const active = tournament.players.filter((player) => player.active).length;
  const used = Math.min(courts.length, Math.floor(active / 4));
  const laterRounds = openRounds(tournament, roundIndex).length > 0;
  const missing = (used + 1) * 4 - active;
  // Матч открытого раунда на корте, которого больше нет: раунд не пересоставляется сам, его могли уже играть.
  const orphaned = tournament.rounds[roundIndex].matches.some(
    (match) => match.score === null && match.court >= courts.length,
  );

  function resize(names: string[]) {
    const resized = resizeCourts(tournament, names, Math.random, roundIndex);
    // Новый корт сразу занимают отдыхающие открытого раунда, если их набралось на матч.
    const next = seatResting(resized, roundIndex, Math.random);
    apply(next, `Кортов теперь ${names.length}.${arrivalNote(tournament, next, roundIndex)}`);
  }

  const rename = (index: number, name: string) =>
    apply(updateSettings(tournament, { courts: courts.map((court, i) => (i === index ? name : court)) }));

  return (
    <>
      <h3 className="section-title">Корты</h3>
      <div className="card">
        <div className="row" role="group" aria-label="Число кортов">
          <span className="row__label">Число кортов</span>
          <div className="stepper">
            <button
              type="button"
              className="icon-button icon-button--tile"
              aria-label="Убрать последний корт"
              disabled={courts.length <= 1}
              onClick={() => resize(courts.slice(0, -1))}
            >
              <Icon name="minus" />
            </button>
            <output className="stepper__value">{courts.length}</output>
            <button
              type="button"
              className="icon-button icon-button--tile"
              aria-label="Добавить корт"
              disabled={courts.length >= MAX_COURTS}
              onClick={() => resize([...courts, `Корт ${courts.length + 1}`])}
            >
              <Icon name="plus" />
            </button>
          </div>
        </div>
        {courts.map((court, index) => (
          <label className="row" key={index}>
            <input
              className="bare-input"
              value={court}
              maxLength={24}
              aria-label={`Название корта ${index + 1}`}
              placeholder={`Корт ${index + 1}`}
              autoComplete="off"
              onFocus={(event) => event.target.select()}
              onChange={(event) => rename(index, event.target.value)}
            />
            <Icon name="pencil" className="row__edit" />
          </label>
        ))}
      </div>
      {used < courts.length && (
        <p className="hint">
          При {active} {plural(active, ["игроке", "игроках", "игроках"])} в игре будет занято кортов: {used} из{" "}
          {courts.length}. Чтобы занять следующий, не хватает {missing}{" "}
          {plural(missing, ["игрока", "игроков", "игроков"])}.
        </p>
      )}
      {(laterRounds || orphaned) && (
        <p className="hint">
          {laterRounds && `Новое число кортов применяется к раундам без счёта после ${round}‑го. `}
          {orphaned &&
            `В раунде ${round} остался матч на убранном корте: чтобы пересоставить раунд, нажмите в нём «Перемешать».`}
        </p>
      )}
    </>
  );
}

function ShareSection() {
  const { tournament, say } = useApp();
  const [link, setLink] = useState<string | null>(null);
  const [code, setCode] = useState<QrImage | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const shareUrl = async () => `${location.origin}${location.pathname}#t=${await encodeShare(tournament)}`;

  /** Запасной путь для браузеров без доступа к буферу обмена: копируется выделенный текст поля. */
  async function copy(url: string) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      field.current?.select();
      copied = document.execCommand("copy");
    }
    if (!copied) return;
    setLink(null);
    say("Ссылка скопирована.");
  }

  async function share() {
    const url = await shareUrl();
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: tournament.name, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      say("Ссылка скопирована.");
    } catch {
      setLink(url);
    }
  }

  async function showCode() {
    const image = qrImage(await shareUrl());
    if (image) setCode(image);
    else say("Турнир слишком большой для QR-кода. Отправьте игрокам ссылку.");
  }

  return (
    <>
      <h3 className="section-title">Ссылка для игроков</h3>
      <div className="card">
        <div className="row row--stack">
          <p className="row__text">
            По ссылке или QR-коду открывается копия турнира на этот момент: раунды, пары и таблица видны, но менять их
            нельзя. Счёт в копии сам не обновляется: чтобы показать свежие результаты, отправьте ссылку или покажите
            код заново.
          </p>
          <button type="button" className="btn" onClick={share}>
            <Icon name="share" />
            Поделиться ссылкой
          </button>
          <button type="button" className="btn" onClick={showCode}>
            <Icon name="qr" />
            Показать QR-код
          </button>
        </div>
      </div>
      {link && (
        <Dialog title="Ссылка на турнир" note="Скопируйте ссылку и отправьте её игрокам." onClose={() => setLink(null)}>
          <input
            ref={field}
            className="input input--link"
            readOnly
            value={link}
            aria-label="Ссылка на турнир"
            onFocus={(event) => event.target.select()}
          />
          <div className="sheet__actions">
            <button type="button" className="btn btn--primary" onClick={() => copy(link)}>
              Скопировать ссылку
            </button>
          </div>
        </Dialog>
      )}
      {code && (
        <Dialog
          title="QR-код турнира"
          note="Наведите на код камеру другого телефона: откроется копия турнира на этот момент."
          onClose={() => setCode(null)}
        >
          {/* Код чёрный на белом в обеих темах: светлый код на тёмном фоне читают не все сканеры. */}
          <svg
            className="qr"
            viewBox={`0 0 ${code.size} ${code.size}`}
            role="img"
            aria-label="QR-код со ссылкой на турнир"
            shapeRendering="crispEdges"
          >
            <rect width={code.size} height={code.size} fill="#fff" />
            <path d={code.path} fill="#000" />
          </svg>
        </Dialog>
      )}
    </>
  );
}

export function SettingsScreen({ onNewTournament, onTakeOver }: SettingsScreenProps) {
  const { tournament, readOnly, apply } = useApp();
  const [confirming, setConfirming] = useState<"new" | "take-over" | null>(null);

  return (
    <section className="screen screen--narrow">
      <h2 className="title screen__title">Турнир</h2>
      {readOnly ? (
        <>
          <div className="card">
            <div className="row row--stack">
              <p className="row__text">
                Это копия для просмотра. Свежие результаты появятся, когда организатор пришлёт новую ссылку.
              </p>
              <button type="button" className="btn" onClick={() => setConfirming("take-over")}>
                Вести турнир на этом устройстве
              </button>
            </div>
          </div>
          {/* Копию пересылают дальше той же ссылкой: адрес в строке браузера турнира не содержит. */}
          <ShareSection />
        </>
      ) : (
        <>
          <div className="card">
            <label className="row">
              <span className="row__label">Название</span>
              <input
                className="bare-input bare-input--end"
                value={tournament.name}
                maxLength={40}
                autoComplete="off"
                onChange={(event) => apply(updateSettings(tournament, { name: event.target.value }))}
              />
              <Icon name="pencil" className="row__edit" />
            </label>
            <div className="row">
              <span className="row__label">Формат</span>
              <span className="row__value">{formats[tournament.format].label}</span>
            </div>
          </div>
          <CourtsFields />
          <ShareSection />
        </>
      )}
      <div className="screen__footer">
        <button type="button" className="btn btn--danger btn--wide" onClick={() => setConfirming("new")}>
          Начать новый турнир
        </button>
      </div>

      {confirming === "new" && (
        <Confirm
          title="Начать новый турнир?"
          text="Раунды и таблица этого турнира будут удалены с устройства. Список игроков и корты перейдут в новый турнир."
          cancelLabel="Оставить турнир"
          confirmLabel="Начать новый"
          danger
          onCancel={() => setConfirming(null)}
          onConfirm={onNewTournament}
        />
      )}
      {confirming === "take-over" && (
        <Confirm
          title="Вести турнир на этом устройстве?"
          text="Копия станет самостоятельным турниром: её можно будет править, но изменения не попадут к организатору, а его новые ссылки перестанут обновлять её автоматически."
          cancelLabel="Только смотреть"
          confirmLabel="Вести турнир"
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null);
            onTakeOver();
          }}
        />
      )}
    </section>
  );
}
