/**
 * Go to Line popup — a line-number field portaled into the focused editor,
 * not onto document.body. Invalid input stays open; a document with no
 * source-line map explains that and offers one switch-to-Source button.
 *
 * @coordinates-with services/editor/goToLineSession.ts — open state and submit
 * @coordinates-with components/Editor/DocumentSplit/DocumentSplitContainer.tsx — the single mount
 * @module components/Editor/GoToLinePopup
 */

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  closeGoToLine,
  confirmGoToLineInSource,
  getGoToLineSession,
  submitGoToLine,
  subscribeGoToLine,
} from "@/services/editor/goToLineSession";
import { isImeKeyEvent } from "@/utils/imeGuard";
import "./go-to-line.css";

function findEditorHost(): HTMLElement | null {
  const focused = document.querySelector(
    ".document-split__pane[data-focused='true'] .editor-container, .document-split__pane[data-focused='true'] .split-pane-editor",
  );
  if (focused instanceof HTMLElement) return focused;
  const any = document.querySelector(".editor-container, .split-pane-editor");
  return any instanceof HTMLElement ? any : null;
}

export function GoToLinePopup() {
  const { t } = useTranslation("editor");
  const session = useSyncExternalStore(subscribeGoToLine, getGoToLineSession, getGoToLineSession);
  const inputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const [value, setValue] = useState("");
  const [host, setHost] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!session.open) return;
    setHost(findEditorHost());
  }, [session.open, session.nonce]);

  useEffect(() => {
    if (!session.open) setValue("");
  }, [session.open]);

  useEffect(() => {
    if (!session.open) return;
    const field = inputRef.current;
    if (!field) return;
    field.focus();
    field.select();
  }, [session.open, session.nonce]);

  if (!session.open) return null;

  const describedBy = session.error ? "go-to-line-error" : session.unmapped ? "go-to-line-hint" : undefined;

  const node = (
    <div className="go-to-line-anchor">
      <form
        className="popup-container go-to-line"
        role="dialog"
        aria-modal="true"
        aria-label={t("goToLine.title")}
        onSubmit={(event) => {
          event.preventDefault();
          if (composingRef.current) return;
          submitGoToLine(value);
        }}
        onKeyDown={(event) => {
          if (isImeKeyEvent(event.nativeEvent)) {
            if (event.key === "Enter") event.preventDefault();
            return;
          }
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          closeGoToLine();
        }}
      >
        <input
          ref={inputRef}
          className="vm-input vm-input--field"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          placeholder={t("goToLine.placeholder")}
          aria-label={t("goToLine.placeholder")}
          aria-invalid={session.error || undefined}
          aria-describedby={describedBy}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
        />
        {session.error ? (
          <p id="go-to-line-error" className="go-to-line__error" role="alert">
            {t("goToLine.invalid")}
          </p>
        ) : null}
        {session.unmapped ? (
          <>
            <p id="go-to-line-hint" className="go-to-line__hint">
              {t("goToLine.unmapped")}
            </p>
            <button type="button" className="vm-btn vm-btn--compact" onClick={confirmGoToLineInSource}>
              {t("goToLine.switchButton")}
            </button>
          </>
        ) : null}
      </form>
    </div>
  );

  if (host) return createPortal(node, host);
  return node;
}
