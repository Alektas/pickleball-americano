import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef } from "react";
import { Icon } from "./Icon";

interface DialogProps {
  title: string;
  /** Строка под заголовком: к чему относится окно. */
  note?: string;
  onClose(): void;
  /** Клавиши, нажатые где угодно в окне, кроме кнопки закрытия. */
  onKeyDown?(event: KeyboardEvent): void;
  children: ReactNode;
}

/** На телефоне выезжает панелью снизу, на широком экране стоит окном по центру. */
export function Dialog({ title, note, onClose, onKeyDown, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    // Фокус встаёт на само окно, а не на кнопку закрытия: иначе у неё появляется рамка, хотя окно открыли касанием.
    sheet.current?.focus();
    // Окно убирается из страницы, не закрываясь, поэтому фокус кнопке, которая его открыла, возвращается здесь.
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose(); // нажатие на затемнение вокруг панели
      }}
    >
      <div
        className="sheet"
        ref={sheet}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (!(event.target as HTMLElement).closest(".sheet__close")) onKeyDown?.(event);
        }}
      >
        <header className="sheet__head">
          <div className="sheet__titles">
            <h2 className="sheet__title" id={titleId}>
              {title}
            </h2>
            {note && <p className="sheet__note">{note}</p>}
          </div>
          <button type="button" className="icon-button sheet__close" aria-label="Закрыть" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="sheet__body">{children}</div>
      </div>
    </dialog>
  );
}

interface ConfirmProps {
  title: string;
  note?: string;
  text: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  /** Ни один ответ не подсказывается: кнопки одинаковые. */
  equal?: boolean;
  onConfirm(): void;
  onCancel(): void;
}

export function Confirm({ title, note, text, confirmLabel, cancelLabel, danger, equal, onConfirm, onCancel }: ConfirmProps) {
  return (
    <Dialog title={title} note={note} onClose={onCancel}>
      <p className="sheet__text">{text}</p>
      <div className="sheet__actions sheet__actions--stack">
        <button type="button" className={danger ? "btn btn--danger" : equal ? "btn" : "btn btn--primary"} onClick={onConfirm}>
          {confirmLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </Dialog>
  );
}
