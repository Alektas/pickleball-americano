import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { RoomRole } from "../domain/shared";
import type { Tournament } from "../domain/types";
import { RoomClient, type RoomSession, parseSession, roomSocket } from "../net/room-client";
import { ROOMS_URL } from "../net/room-link";

const STORAGE_KEY = "pickleball-americano:shared:v1";
/** Обрыв короче не показывается: телефон переподключается сам, и надпись только мелькала бы. */
const OFFLINE_AFTER_MS = 2500;

function loadSession(): RoomSession | null {
  try {
    return parseSession(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

function storeSession(session: RoomSession | null): void {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Хранилище недоступно (частный режим): общий турнир живёт, пока открыта вкладка.
  }
}

interface RoomEvents {
  onTournament(tournament: Tournament, role: RoomRole): void;
  onGone(role: RoomRole): void;
  onKept(rounds: number[]): void;
}

/** Связывает общий турнир с экраном: хранит его на устройстве и держит соединение, пока страница открыта. */
export function useRoom(tournamentId: string | undefined, events: RoomEvents) {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const latest = useRef(events);
  latest.current = events;
  /** Соединение, которому сейчас разрешено менять экран. */
  const active = useRef<RoomClient | null>(null);

  const build = useCallback((session: RoomSession): RoomClient => {
    const client: RoomClient = new RoomClient(
      session,
      {
        onChange() {
          if (active.current !== client) return;
          storeSession(client.session);
          latest.current.onTournament(client.view, client.session.role);
          redraw();
        },
        onGone() {
          if (active.current !== client) return;
          active.current = null;
          storeSession(null);
          setClient(null);
          latest.current.onGone(client.session.role);
        },
        onKept: (rounds) => latest.current.onKept(rounds),
      },
      roomSocket(ROOMS_URL),
    );
    return client;
  }, []);

  const [client, setClient] = useState<RoomClient | null>(() => {
    const session = ROOMS_URL ? loadSession() : null;
    // Турнир на устройстве могли сменить, пока общий ввод был недоступен: чужой счёт в него не попадёт.
    return session && session.server.id === tournamentId ? build(session) : null;
  });

  useEffect(() => {
    if (!client) return;
    active.current = client;
    client.start();
    const wake = () => {
      if (document.visibilityState === "visible") client.wake();
    };
    const sleep = () => client.sleep();
    window.addEventListener("online", wake);
    window.addEventListener("pageshow", wake);
    window.addEventListener("offline", sleep);
    document.addEventListener("visibilitychange", wake);
    return () => {
      client.stop();
      window.removeEventListener("online", wake);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("offline", sleep);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [client]);

  const online = client?.online ?? true;
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (online) {
      setOffline(false);
      return;
    }
    const timer = setTimeout(() => setOffline(true), OFFLINE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [online]);

  const enter = useCallback(
    (session: RoomSession) => {
      active.current?.stop();
      active.current = build(session);
      storeSession(session);
      setClient(active.current);
    },
    [build],
  );

  // Соединение закрывается сразу: пришедшая следом правка не вернёт на экран турнир, из которого вышли.
  const leave = useCallback(() => {
    active.current?.stop();
    active.current = null;
    storeSession(null);
    setClient(null);
  }, []);

  return { client, offline, enter, leave };
}
