/**
 * Focus management for the read-only image viewer dialog.
 *
 * Purpose: the viewer is `aria-modal`, so keyboard focus must stay inside it.
 * This hook moves focus to the close button on open, wraps Tab/Shift+Tab at
 * the dialog edges, closes on Escape (ignoring IME composition), and restores
 * focus to the triggering element on unmount.
 *
 * Key decisions:
 *   - The keydown listener is on `window`, not the panel: a Tab that has
 *     escaped the dialog is still caught and pulled back, matching Escape.
 *   - Only the two boundary keys and an escaped focus are intercepted;
 *     interior Tab moves are left to the browser, so normal dialog tabbing is
 *     untouched.
 *
 * @coordinates-with components/Editor/ImageViewer/ImageViewer.tsx — sole user
 * @module components/Editor/ImageViewer/useImageViewerDialogFocus
 */

import { useEffect, type RefObject } from "react";
import { isImeKeyEvent } from "@/utils/imeGuard";

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/** The dialog's Tab-order elements, in DOM order. */
export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

/**
 * Wrap Tab/Shift+Tab at the dialog's edges. Returns true when focus moved.
 *
 * `Tab` on the last control focuses the first; `Shift+Tab` on the first
 * focuses the last. If focus has escaped the dialog, the next Tab brings it
 * back to the first (or last when shifted) control.
 */
export function trapTabFocus(
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "preventDefault">,
  container: HTMLElement | null,
): boolean {
  if (event.key !== "Tab") return false;
  const focusable = getFocusableElements(container);
  if (focusable.length === 0) return false;

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  const escaped = !container?.contains(active);

  if (event.shiftKey ? active === first || escaped : active === last || escaped) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return true;
  }
  return false;
}

/**
 * Install the dialog's focus lifecycle. `onClose` must be stable (the
 * component wraps it in `useCallback`) so the effect does not re-run.
 */
export function useImageViewerDialogFocus(
  trigger: HTMLElement | null,
  dialogRef: RefObject<HTMLElement | null>,
  closeButtonRef: RefObject<HTMLButtonElement | null>,
  onClose: () => void,
): void {
  useEffect(() => {
    const previous =
      trigger ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const raf = requestAnimationFrame(() => closeButtonRef.current?.focus());

    const onKeyDown = (event: KeyboardEvent) => {
      if (isImeKeyEvent(event)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      trapTabFocus(event, dialogRef.current);
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
      // A detached node cannot take focus and would throw in some engines.
      if (previous?.isConnected && typeof previous.focus === "function") {
        previous.focus();
      }
    };
  }, [trigger, onClose, dialogRef, closeButtonRef]);
}
