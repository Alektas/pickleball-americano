import { BallMark } from "./Icon";

export type JoinState = "opening" | "offline" | "gone";

const texts: Record<JoinState, string> = {
  opening: "Открываем турнир…",
  offline: "Турнир не открылся: нет связи с сервером.",
  gone: "По этой ссылке турнира нет: организатор выключил общий ввод счёта или турнир давно не меняли, и он удалён.",
};

/** Экран, пока открывается общий турнир по ссылке: без него гость увидел бы форму создания своего турнира. */
export function JoinScreen({ state, onRetry, onCancel }: { state: JoinState; onRetry(): void; onCancel(): void }) {
  return (
    <main className="join">
      <BallMark />
      <p className="join__text" role="status">
        {texts[state]}
      </p>
      {state !== "opening" && (
        <div className="join__actions">
          {state === "offline" && (
            <button type="button" className="btn btn--primary" onClick={onRetry}>
              Открыть ещё раз
            </button>
          )}
          <button type="button" className="btn" onClick={onCancel}>
            Вернуться в приложение
          </button>
        </div>
      )}
    </main>
  );
}
