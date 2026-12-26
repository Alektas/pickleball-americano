import { useRef, useState } from "react";
import { encodeShare } from "../domain/codec";
import { KEEP_DAYS } from "../domain/shared";
import { matchesInPlay, openRounds, playsNonstop, resizeCourts, seatResting, updateSettings } from "../domain/tournament";
import { arrivalNote, plural, useApp } from "./app-context";
import { Confirm, Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { type QrImage, qrImage } from "./qr";
import { formats } from "./Setup";

const MAX_COURTS = 20;

interface SettingsScreenProps {
  onNewTournament(): void;
  onTakeOver(): void;
  /** Нет, если сервер общего ввода не задан при сборке. */
  onStartSharing?: () => Promise<void>;
  onStopSharing(): void;
}

function CourtsFields() {
  const { tournament, apply, roundIndex } = useApp();
  const courts = tournament.courts;
  const round = roundIndex + 1;

  const active = tournament.players.filter((player) => player.active).length;
  const used = Math.min(courts.length, Math.floor(active / 4));
  const laterRounds = openRounds(tournament, roundIndex).length > 0;
  const missing = (used + 1) * 4 - active;
  const nonstop = playsNonstop(tournament.format);
  // Матч на корте, которого больше нет: сам он не пересоставляется, его могли уже играть.
  const orphaned = matchesInPlay(tournament, roundIndex).some(
    (match) => match.score === null && match.court >= courts.length,
  );

  function resize(names: string[]) {
    const resized = resizeCourts(tournament, names, Math.random, roundIndex);
    // Новый корт сразу занимают свободные игроки, если их набралось на матч.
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
            (nonstop
              ? "На убранном корте ещё идёт матч: доиграйте его, и новые там собираться не будут."
              : `В раунде ${round} остался матч на убранном корте: чтобы пересоставить раунд, нажмите в нём «Перемешать».`)}
        </p>
      )}
    </>
  );
}

interface LinkButtonsProps {
  /** Что откроется по ссылке: входит в подписи кнопок для программ чтения с экрана. */
  label: string;
  getUrl(): Promise<string>;
  codeTitle: string;
  codeNote: string;
  compact?: boolean;
}

/** Отправляет ссылку системным окном или через буфер обмена и показывает её QR-кодом. */
function LinkButtons({ label, getUrl, codeTitle, codeNote, compact }: LinkButtonsProps) {
  const { tournament, say } = useApp();
  const [link, setLink] = useState<string | null>(null);
  const [code, setCode] = useState<QrImage | null>(null);
  const field = useRef<HTMLInputElement>(null);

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
    const url = await getUrl();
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
    const image = qrImage(await getUrl());
    if (image) setCode(image);
    else say("Турнир слишком большой для QR-кода. Отправьте игрокам ссылку.");
  }

  const className = compact ? "btn btn--compact" : "btn";
  return (
    <>
      <button type="button" className={className} aria-label={compact ? `Поделиться: ${label}` : undefined} onClick={share}>
        <Icon name="share" />
        {compact ? "Поделиться" : "Поделиться ссылкой"}
      </button>
      <button type="button" className={className} aria-label={compact ? `Показать QR-код: ${label}` : undefined} onClick={showCode}>
        <Icon name="qr" />
        {compact ? "QR-код" : "Показать QR-код"}
      </button>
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
        <Dialog title={codeTitle} note={codeNote} onClose={() => setCode(null)}>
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

/** Ссылка с копией турнира на один момент: работает без сервера. */
function CopySection() {
  const { tournament } = useApp();
  return (
    <>
      <h3 className="section-title">Ссылка для игроков</h3>
      <div className="card">
        <div className="row row--stack">
          <p className="row__text">
            По ссылке или QR-коду открывается копия турнира на этот момент: матчи, пары и таблица видны, но менять их
            нельзя. Счёт в копии сам не обновляется: чтобы показать свежие результаты, отправьте ссылку или покажите
            код заново.
          </p>
          <LinkButtons
            label="копия турнира"
            getUrl={async () => `${location.origin}${location.pathname}#t=${await encodeShare(tournament)}`}
            codeTitle="QR-код турнира"
            codeNote="Наведите на код камеру другого телефона: откроется копия турнира на этот момент."
          />
        </div>
      </div>
    </>
  );
}

const roomLinks = {
  scorer: {
    title: "Ссылка для ввода счёта",
    note: "По ней можно внести и исправить счёт любого матча",
    codeTitle: "QR-код для ввода счёта",
    codeNote: "Наведите на код камеру другого телефона: с него можно будет вносить счёт.",
  },
  viewer: {
    title: "Ссылка для просмотра",
    note: "Матчи и таблица по ней обновляются сами",
    codeTitle: "QR-код для просмотра",
    codeNote: "Наведите на код камеру другого телефона: откроются матчи и таблица.",
  },
} as const;

/** Общий ввод счёта: у организатора включается и выключается, у остальных пересылается своя ссылка. */
function RoomSection({ onStart, onStop }: { onStart?: () => Promise<void>; onStop(): void }) {
  const { room } = useApp();
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);

  if (!room) {
    if (!onStart) return null;
    return (
      <>
        <h3 className="section-title">Общий ввод счёта</h3>
        <div className="card">
          <div className="row row--stack">
            <p className="row__text">
              Игроки смогут вносить счёт со своих телефонов и видеть таблицу без обновления. Имена, рейтинги и счёт
              будут храниться на сервере, их увидит каждый, у кого есть ссылка. Турнир удалится через {KEEP_DAYS} дней
              после последней правки.
            </p>
            <button
              type="button"
              className="btn"
              disabled={starting}
              onClick={async () => {
                setStarting(true);
                await onStart();
                setStarting(false);
              }}
            >
              <Icon name="players" />
              {starting ? "Включаем…" : "Включить общий ввод счёта"}
            </button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <h3 className="section-title">{room.role === "owner" ? "Общий ввод счёта" : "Поделиться турниром"}</h3>
      <div className="card">
        {(["scorer", "viewer"] as const).map((role) => {
          const url = room.links[role];
          const { title, note, codeTitle, codeNote } = roomLinks[role];
          return (
            url && (
              <div className="row row--stack" key={role}>
                <div>
                  <span className="row__label">{title}</span>
                  <span className="row__note">{note}</span>
                </div>
                <div className="row__buttons">
                  <LinkButtons label={title} getUrl={async () => url} codeTitle={codeTitle} codeNote={codeNote} compact />
                </div>
              </div>
            )
          );
        })}
        {room.role === "owner" && (
          <button type="button" className="row row--action" onClick={() => setStopping(true)}>
            Выключить общий ввод
          </button>
        )}
      </div>
      {stopping && (
        <Confirm
          title="Выключить общий ввод?"
          text="Ссылки перестанут работать, турнир удалится с сервера. На этом устройстве он останется вместе со всем счётом."
          cancelLabel="Оставить включённым"
          confirmLabel="Выключить"
          danger
          onCancel={() => setStopping(false)}
          onConfirm={() => {
            setStopping(false);
            onStop();
          }}
        />
      )}
    </>
  );
}

const pendingText = (pending: number) =>
  pending === 0
    ? ""
    : ` На сервер ещё не ${plural(pending, ["отправлен", "отправлены", "отправлены"])} ${pending} ${plural(pending, ["счёт", "счёта", "счетов"])}: без связи ${plural(pending, ["он пропадёт", "они пропадут", "они пропадут"])}.`;

export function SettingsScreen({ onNewTournament, onTakeOver, onStartSharing, onStopSharing }: SettingsScreenProps) {
  const { tournament, readOnly, room, apply } = useApp();
  const [confirming, setConfirming] = useState<"new" | "take-over" | null>(null);

  return (
    <section className="screen screen--narrow">
      <h2 className="title screen__title">Турнир</h2>
      {readOnly ? (
        <>
          <div className="card">
            <div className="row row--stack">
              <p className="row__text">
                {room
                  ? room.role === "scorer"
                    ? "Счёт можно вносить с этого телефона, а состав, корты и матчи меняет организатор."
                    : "Матчи и таблица обновляются сами. Чтобы вносить счёт, попросите у организатора ссылку для ввода счёта."
                  : "Это копия для просмотра. Свежие результаты появятся, когда организатор пришлёт новую ссылку."}
              </p>
              <button type="button" className="btn" onClick={() => setConfirming("take-over")}>
                Вести турнир на этом устройстве
              </button>
            </div>
          </div>
          {/* Турнир пересылают дальше той же ссылкой: адрес в строке браузера её не содержит. */}
          {room ? <RoomSection onStop={onStopSharing} /> : <CopySection />}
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
          <RoomSection onStart={onStartSharing} onStop={onStopSharing} />
          {/* При общем вводе вместо копии на один момент отправляют ссылку, которая обновляется сама. */}
          {!room && <CopySection />}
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
          text={`Матчи и таблица этого турнира будут удалены с устройства. Список игроков и корты перейдут в новый турнир.${
            room?.role === "owner" ? ` По отправленным ссылкам итоги будут открываться ещё ${KEEP_DAYS} дней.` : ""
          }${pendingText(room?.pending ?? 0)}`}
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
          text={
            room
              ? `На этом устройстве появится отдельный турнир: его можно будет править целиком, но изменения не попадут к организатору, а его счёт перестанет приходить сюда.${pendingText(room.pending)}`
              : "Копия станет самостоятельным турниром: её можно будет править, но изменения не попадут к организатору, а его новые ссылки перестанут обновлять её автоматически."
          }
          cancelLabel={room ? "Оставить как есть" : "Только смотреть"}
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
