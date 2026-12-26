import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Saved, decideLink, decodeShare, parseSaved } from "../domain/codec";
import { adaptedRound, applyEdit, findMatch } from "../domain/shared";
import { createTournament, defaultRound, drawsRoundByRound, hasScoreAfter } from "../domain/tournament";
import type { Format, Tournament } from "../domain/types";
import { type RoomSession, createRoom, joinRoom, roomSocket } from "../net/room-client";
import { ROOMS_URL, type RoomLink, parseRoomHash, roomLink } from "../net/room-link";
import { type AppApi, AppContext, NOTICE_MS, type RoomInfo } from "./app-context";
import { Confirm } from "./Dialog";
import { BallMark, Icon, type IconName } from "./Icon";
import { JoinScreen, type JoinState } from "./JoinScreen";
import { rememberRatings } from "./rating-book";
import { PlayersScreen } from "./PlayersScreen";
import { RefusedScore } from "./RefusedScore";
import { RoundScreen } from "./RoundScreen";
import { SettingsScreen } from "./SettingsScreen";
import { Setup } from "./Setup";
import { TableScreen } from "./TableScreen";
import { useRoom } from "./use-room";

const STORAGE_KEY = "pickleball-americano:v1";

type Tab = "round" | "table" | "players" | "settings";

const tabs: Array<{ id: Tab; label: string; icon: IconName }> = [
  { id: "round", label: "Раунд", icon: "round" },
  { id: "table", label: "Таблица", icon: "table" },
  { id: "players", label: "Игроки", icon: "players" },
  { id: "settings", label: "Турнир", icon: "settings" },
];

interface Notice {
  text: string;
  /** Возвращает состояние до действия: есть только у сообщений, которые можно отменить. */
  undo?(): void;
}

/** Говорит, какие раунды микс составил заново после раунда `played`. */
function adaptedText(played: number, rounds: number): string {
  const first = played + 2;
  const subject = first === rounds ? `Раунд ${rounds} составлен` : `Раунды ${first}–${rounds} составлены`;
  return `${subject} заново по новым рейтингам.`;
}

/** Турнир из ссылки: копия на один момент или общий, к которому нужно подключиться. */
interface Linked {
  tournament: Tournament;
  session?: RoomSession;
}

function loadSaved(): Saved | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const saved = parseSaved(raw);
    // Нечитаемые данные откладываются в сторону, чтобы новый турнир их не затёр.
    if (raw && !saved) localStorage.setItem(`${STORAGE_KEY}:broken`, raw);
    return saved;
  } catch {
    return null;
  }
}

function store(saved: Saved | null): void {
  try {
    if (saved) localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Хранилище недоступно (частный режим): турнир живёт, пока открыта вкладка.
  }
}

export function App() {
  const [saved, setSaved] = useState<Saved | null>(loadSaved);
  const [tab, setTab] = useState<Tab>("round");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [linked, setLinked] = useState<Linked | null>(null);
  const [joining, setJoining] = useState<{ link: RoomLink; state: JoinState } | null>(null);
  const [carried, setCarried] = useState<{ names: string[]; format: Format; courts: string[] }>({
    names: [],
    format: "americano",
    courts: [],
  });
  // Выбранный раунд хранится здесь, а не в экране раунда: от него отсчитываются замены на экране игроков.
  const [viewed, setViewed] = useState(() => (saved ? defaultRound(saved.tournament) : 0));
  /** Турнир до того, как микс составил раунды после `played` заново. */
  const [replaced, setReplaced] = useState<{ before: Tournament; played: number } | null>(null);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const viewedRef = useRef(viewed);
  viewedRef.current = viewed;
  /** Общий ввод выключает сам организатор: тогда сообщение другое, чем при удалении турнира с сервера. */
  const ending = useRef(false);

  const { client, offline, enter, leave } = useRoom(saved?.tournament.id, {
    onTournament(tournament, role) {
      const before = savedRef.current?.tournament;
      const last = tournament.rounds.length - 1;
      setSaved({ role: role === "owner" ? "owner" : "viewer", tournament });
      // Организатор начал новый раунд мексикано: у остальных он открывается сам, если они смотрели последний.
      const watchedLast = before && viewedRef.current === before.rounds.length - 1 && last > viewedRef.current;
      if (role !== "owner" && watchedLast && drawsRoundByRound(tournament.format)) setViewed(last);
      const adapted = before && announceAdapted(before, tournament, role === "owner");
      if (adapted) setNotice(adapted);
    },
    onGone(role) {
      if (role !== "owner") setNotice({ text: "Общий ввод счёта закончился. На этом устройстве осталась копия турнира." });
      else if (ending.current) setNotice({ text: "Общий ввод счёта выключен. Турнир остался на этом устройстве." });
      else setNotice({ text: "Турнир удалён с сервера, ссылки больше не работают. На этом устройстве он сохранился." });
      ending.current = false;
    },
    onKept(rounds) {
      const list = rounds.map((round) => round + 1).join(", ");
      setNotice({
        text:
          rounds.length === 1
            ? `В раунде ${list} уже внесли счёт, поэтому его матчи остались прежними.`
            : `В раундах ${list} уже внесли счёт, поэтому их матчи остались прежними.`,
      });
    },
  });

  useEffect(() => {
    store(saved);
    if (saved?.role === "owner") rememberRatings(saved.tournament);
  }, [saved]);

  // Новый экран открывается с начала, а не с места, до которого был прокручен предыдущий.
  const tournamentId = saved?.tournament.id;
  useEffect(() => {
    // В фигурных скобках: scrollTo в новых браузерах возвращает Promise, а эффект вправе вернуть только функцию очистки.
    window.scrollTo(0, 0);
  }, [tab, tournamentId]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const openLinked = useCallback(({ tournament, session }: Linked) => {
    setSaved({ role: session?.role === "owner" ? "owner" : "viewer", tournament });
    setViewed(defaultRound(tournament));
    setTab("round");
    setLinked(null);
    setNotice(null);
    if (session) enter(session);
    else leave();
  }, [enter, leave]);

  const clientRef = useRef(client);
  clientRef.current = client;

  const join = useCallback(
    async (link: RoomLink) => {
      const current = clientRef.current?.session;
      const clearHash = () => history.replaceState(null, "", location.pathname + location.search);
      if (current?.id === link.id && (current.role === "owner" || current.key === link.key)) {
        clearHash();
        if (current.role === "owner") setNotice({ text: "Этот турнир ведётся на этом устройстве, ссылка его не изменила." });
        return;
      }
      setJoining({ link, state: "opening" });
      const session = await joinRoom(link.id, link.key, roomSocket(ROOMS_URL));
      if (typeof session === "string") {
        setJoining({ link, state: session });
        return;
      }
      setJoining(null);
      clearHash();
      if (current?.id === link.id) {
        // По второй ссылке того же турнира права только прибавляются, а неотправленный счёт остаётся в очереди.
        if (current.role === "viewer") openLinked({ tournament: session.server, session: { ...session, queue: current.queue } });
        return;
      }
      const opened = { tournament: session.server, session };
      if (savedRef.current?.role === "owner") setLinked(opened);
      else openLinked(opened);
    },
    [openLinked],
  );

  useEffect(() => {
    async function readLink() {
      const room = ROOMS_URL ? parseRoomHash(location.hash) : null;
      if (room) return join(room);
      const packed = location.hash.match(/^#t=(.+)$/)?.[1];
      if (!packed) return;
      history.replaceState(null, "", location.pathname + location.search);
      const tournament = await decodeShare(packed);
      if (!tournament) {
        setNotice({ text: "Ссылка на турнир повреждена и не открылась." });
        return;
      }
      const decision = decideLink(savedRef.current, tournament);
      if (decision === "open-as-viewer") openLinked({ tournament });
      else if (decision === "ask-replace") setLinked({ tournament });
      else setNotice({ text: "Этот турнир уже ведётся на этом устройстве, ссылка его не изменила." });
    }
    void readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, [openLinked, join]);

  const api = useMemo<AppApi | null>(() => {
    if (!saved) return null;
    const role = client?.session.role;
    const links: RoomInfo["links"] = {};
    if (client && role) {
      const { id, key, links: keys } = client.session;
      if (keys) Object.assign(links, { scorer: roomLink({ id, key: keys.scorer }), viewer: roomLink({ id, key: keys.viewer }) });
      else if (role !== "owner") links[role] = roomLink({ id, key });
    }
    const waiting = client?.pending ?? [];
    return {
      tournament: saved.tournament,
      readOnly: saved.role === "viewer",
      canScore: saved.role === "owner" || role === "scorer",
      room: role ? { role, offline, pending: waiting.length, links } : null,
      // После отмены действия раундов может стать меньше, чем было при выборе.
      roundIndex: Math.min(viewed, saved.tournament.rounds.length - 1),
      showRound: setViewed,
      apply(next, text) {
        const before = saved.tournament;
        setReplaced(null);
        // В общем турнире отмена возвращает состав, а счёт, внесённый с других телефонов, остаётся.
        if (client) client.edit({ kind: "lineup", tournament: next });
        else setSaved({ role: saved.role, tournament: next });
        const undo = client ? () => client.edit({ kind: "lineup", tournament: before }) : () => restore(before);
        setNotice(text ? { text, undo } : null);
      },
      saveScore(round, teams, was, score) {
        const before = saved.tournament;
        const edit = { kind: "score", round, teams, was, score } as const;
        const after = applyEdit(before, edit).tournament;
        if (client) client.edit(edit);
        else setSaved({ role: saved.role, tournament: after });
        const undo = client ? () => client.edit({ ...edit, was: score, score: was }) : () => restore(before);
        // Стёртый счёт можно вернуть: сообщение с текстом получает кнопку отмены.
        if (score === null) setNotice({ text: "Счёт матча стёрт.", undo });
        else if (offline) setNotice({ text: "Нет связи. Счёт сохранён на этом устройстве и отправится сам." });
        else setNotice(announceAdapted(before, after, saved.role === "owner"));
      },
      replacedPairs:
        replaced && replaced.before.id === saved.tournament.id && !hasScoreAfter(saved.tournament, replaced.played)
          ? {
              played: replaced.played,
              restore() {
                restorePairs(replaced.before);
                setNotice({ text: "Прежние пары возвращены." });
              },
            }
          : null,
      isWaiting: (round, match) =>
        waiting.some((edit) => edit.round === round && findMatch(saved.tournament, round, edit.teams) === match),
      say: (text) => setNotice({ text }),
    };
    // Состояние общего турнира меняется вместе с saved, кроме очереди и связи: они перечислены отдельно.
  }, [saved, viewed, client, client?.session, offline, replaced]);

  /** Отмена на своём турнире возвращает его целиком. */
  function restore(before: Tournament) {
    const current = savedRef.current;
    if (!current) return;
    // Номер правки только растёт, иначе ссылка с отменённым состоянием выглядела бы новее текущего.
    setSaved({ role: current.role, tournament: { ...before, rev: current.tournament.rev + 1 } });
  }

  /** Если счёт изменил следующие раунды микса, готовит сообщение об этом; вернуть прежние пары может организатор. */
  function announceAdapted(before: Tournament, after: Tournament, owner: boolean): Notice | null {
    const played = adaptedRound(before, after);
    if (played === null) return null;
    if (owner) setReplaced({ before, played });
    return { text: adaptedText(played, after.rounds.length), undo: owner ? () => restorePairs(before) : undefined };
  }

  /** Возвращает прежние пары, а внесённый счёт оставляет. */
  function restorePairs(before: Tournament) {
    const edit = { kind: "lineup", tournament: before } as const;
    const current = savedRef.current;
    setReplaced(null);
    if (clientRef.current) clientRef.current.edit(edit);
    else if (current) setSaved({ role: current.role, tournament: applyEdit(current.tournament, edit).tournament });
  }

  /** Включает общий ввод: турнир отправляется на сервер, а устройство остаётся устройством организатора. */
  async function startSharing(): Promise<void> {
    if (!saved) return;
    try {
      const session = await createRoom(ROOMS_URL, saved.tournament);
      // Пока турнир отправлялся, его могли изменить: правка уйдёт следом.
      const latest = savedRef.current?.tournament ?? saved.tournament;
      enter(latest === saved.tournament ? session : { ...session, queue: [{ id: "latest", edit: { kind: "lineup", tournament: latest } }] });
      setNotice(null);
    } catch {
      setNotice({ text: "Не удалось включить общий ввод: нет связи с сервером. Попробуйте ещё раз." });
    }
  }

  function stopSharing() {
    ending.current = client?.end() ?? false;
    if (!ending.current) setNotice({ text: "Нет связи с сервером, общий ввод пока не выключен. Попробуйте ещё раз, когда связь вернётся." });
  }

  const toast = notice && (
    <div className="toast" role="status">
      <span className="toast__text">{notice.text}</span>
      {notice.undo && (
        <button
          type="button"
          className="toast__action"
          onClick={() => {
            notice.undo?.();
            setNotice({ text: "Действие отменено." });
          }}
        >
          Отменить
        </button>
      )}
    </div>
  );

  const linkPrompt = linked && saved && (
    <Confirm
      title="Открыть турнир из ссылки?"
      text={
        linked.session
          ? `Турнир «${saved.tournament.name}», который ведётся на этом устройстве, будет заменён общим турниром «${linked.tournament.name}».`
          : `Турнир «${saved.tournament.name}», который ведётся на этом устройстве, будет заменён копией для просмотра «${linked.tournament.name}».`
      }
      cancelLabel="Оставить мой турнир"
      confirmLabel={linked.session ? "Открыть общий турнир" : "Открыть копию"}
      danger
      onCancel={() => setLinked(null)}
      onConfirm={() => openLinked(linked)}
    />
  );

  if (joining) {
    return (
      <JoinScreen
        state={joining.state}
        onRetry={() => void join(joining.link)}
        onCancel={() => {
          history.replaceState(null, "", location.pathname + location.search);
          setJoining(null);
        }}
      />
    );
  }

  if (!saved || !api) {
    return (
      <>
        <Setup
          initial={carried}
          onStart={(input) => {
            setSaved({ role: "owner", tournament: createTournament(input, Math.random) });
            setViewed(0);
            setTab("round");
          }}
        />
        {toast}
      </>
    );
  }

  const refused = client?.refused;
  const badge = api.room
    ? api.room.offline
      ? "Нет связи"
      : api.room.role === "viewer" && "Только просмотр"
    : api.readOnly && "Копия для просмотра";

  return (
    <AppContext.Provider value={api}>
      <div className="app">
        <header className="topbar">
          <h1 className="brand">
            <BallMark />
            <span className="brand__name">{saved.tournament.name || "Турнир"}</span>
          </h1>
          {badge && <span className="badge viewer-note">{badge}</span>}
          <nav className="tabs" aria-label="Разделы турнира">
            {tabs.map((item) => (
              <button
                type="button"
                key={item.id}
                className="tabs__item"
                aria-current={tab === item.id ? "page" : undefined}
                onClick={() => setTab(item.id)}
              >
                <span className="tabs__icon">
                  <Icon name={item.icon} />
                </span>
                {item.label}
              </button>
            ))}
          </nav>
        </header>
        <main>
          {tab === "round" && (
            <RoundScreen onOpenPlayers={() => setTab("players")} onOpenTable={() => setTab("table")} />
          )}
          {tab === "table" && <TableScreen />}
          {tab === "players" && <PlayersScreen />}
          {tab === "settings" && (
            <SettingsScreen
              onNewTournament={() => {
                setCarried({
                  names: saved.tournament.players.map((player) => player.name),
                  format: saved.tournament.format,
                  courts: saved.tournament.courts,
                });
                leave();
                setSaved(null);
                setNotice(null);
              }}
              onTakeOver={() => {
                leave();
                setSaved({ role: "owner", tournament: saved.tournament });
                setNotice(null);
              }}
              onStartSharing={ROOMS_URL ? startSharing : undefined}
              onStopSharing={stopSharing}
            />
          )}
        </main>
        {toast}
        {linkPrompt}
        {refused && client && (
          <RefusedScore
            key={refused.id}
            tournament={saved.tournament}
            edit={refused.edit}
            refusal={refused.refused}
            onSettle={(replace) => client.settle(refused.id, replace)}
          />
        )}
      </div>
    </AppContext.Provider>
  );
}
