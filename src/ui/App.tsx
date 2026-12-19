import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Saved, decideLink, decodeShare, parseSaved } from "../domain/codec";
import { createTournament, defaultRound } from "../domain/tournament";
import type { Format, Tournament } from "../domain/types";
import { type AppApi, AppContext, NOTICE_MS } from "./app-context";
import { Confirm } from "./Dialog";
import { BallMark, Icon, type IconName } from "./Icon";
import { rememberRatings } from "./rating-book";
import { PlayersScreen } from "./PlayersScreen";
import { RoundScreen } from "./RoundScreen";
import { SettingsScreen } from "./SettingsScreen";
import { Setup } from "./Setup";
import { TableScreen } from "./TableScreen";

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
  /** Состояние до действия: есть только у сообщений, которые можно отменить. */
  restore?: Saved;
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
  const [linked, setLinked] = useState<Tournament | null>(null);
  const [carried, setCarried] = useState<{ names: string[]; format: Format; courts: string[] }>({
    names: [],
    format: "americano",
    courts: [],
  });
  // Выбранный раунд хранится здесь, а не в экране раунда: от него отсчитываются замены на экране игроков.
  const [viewed, setViewed] = useState(() => (saved ? defaultRound(saved.tournament) : 0));
  const savedRef = useRef(saved);
  savedRef.current = saved;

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

  const openAsViewer = useCallback((tournament: Tournament) => {
    setSaved({ role: "viewer", tournament });
    setViewed(defaultRound(tournament));
    setTab("round");
    setLinked(null);
  }, []);

  useEffect(() => {
    async function readLink() {
      const packed = location.hash.match(/^#t=(.+)$/)?.[1];
      if (!packed) return;
      history.replaceState(null, "", location.pathname + location.search);
      const tournament = await decodeShare(packed);
      if (!tournament) {
        setNotice({ text: "Ссылка на турнир повреждена и не открылась." });
        return;
      }
      const decision = decideLink(savedRef.current, tournament);
      if (decision === "open-as-viewer") openAsViewer(tournament);
      else if (decision === "ask-replace") setLinked(tournament);
      else setNotice({ text: "Этот турнир уже ведётся на этом устройстве, ссылка его не изменила." });
    }
    void readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, [openAsViewer]);

  const api = useMemo<AppApi | null>(() => {
    if (!saved) return null;
    return {
      tournament: saved.tournament,
      readOnly: saved.role === "viewer",
      // После отмены действия раундов может стать меньше, чем было при выборе.
      roundIndex: Math.min(viewed, saved.tournament.rounds.length - 1),
      showRound: setViewed,
      apply(next, text) {
        setSaved({ role: saved.role, tournament: next });
        setNotice(text ? { text, restore: saved } : null);
      },
      say: (text) => setNotice({ text }),
    };
  }, [saved, viewed]);

  function undo() {
    if (!notice?.restore || !saved) return;
    // Номер правки только растёт, иначе ссылка с отменённым состоянием выглядела бы новее текущего.
    const tournament = { ...notice.restore.tournament, rev: saved.tournament.rev + 1 };
    setSaved({ role: notice.restore.role, tournament });
    setNotice({ text: "Действие отменено." });
  }

  const toast = notice && (
    <div className="toast" role="status">
      <span className="toast__text">{notice.text}</span>
      {notice.restore && (
        <button type="button" className="toast__action" onClick={undo}>
          Отменить
        </button>
      )}
    </div>
  );

  const linkPrompt = linked && saved && (
    <Confirm
      title="Открыть турнир из ссылки?"
      text={`Турнир «${saved.tournament.name}», который ведётся на этом устройстве, будет заменён копией для просмотра «${linked.name}».`}
      cancelLabel="Оставить мой турнир"
      confirmLabel="Открыть копию"
      danger
      onCancel={() => setLinked(null)}
      onConfirm={() => openAsViewer(linked)}
    />
  );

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

  return (
    <AppContext.Provider value={api}>
      <div className="app">
        <header className="topbar">
          <h1 className="brand">
            <BallMark />
            <span className="brand__name">{saved.tournament.name || "Турнир"}</span>
          </h1>
          {api.readOnly && <span className="badge viewer-note">Копия для просмотра</span>}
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
                setSaved(null);
                setNotice(null);
              }}
              onTakeOver={() => setSaved({ role: "owner", tournament: saved.tournament })}
            />
          )}
        </main>
        {toast}
        {linkPrompt}
      </div>
    </AppContext.Provider>
  );
}
