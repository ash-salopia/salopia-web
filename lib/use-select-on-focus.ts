"use client";

import { useEffect } from "react";

// Tapping/clicking into a box selects what's in it, so typing replaces
// it ("8" -> type "10") instead of having to delete it first. Applies to
// every single-line text/number box in the coach app; multi-line notes
// (textarea) are left alone so you can click to a spot and edit. A box
// can opt out with data-no-select-all.
const TYPES = new Set(["text", "number", "search", "tel", "email", "url", ""]);

function selectable(t: EventTarget | null): t is HTMLInputElement {
  return (
    t instanceof HTMLInputElement &&
    TYPES.has(t.type) &&
    !t.readOnly &&
    !t.disabled &&
    !t.closest("[data-no-select-all]")
  );
}

export function useSelectOnFocus() {
  useEffect(() => {
    let justFocused: HTMLInputElement | null = null;
    const onFocus = (e: FocusEvent) => {
      const el = e.target;
      if (!selectable(el) || !el.value) return;
      justFocused = el;
      // After the browser has placed the caret from the click.
      setTimeout(() => {
        if (document.activeElement === el) {
          try {
            el.select();
          } catch {}
        }
      }, 0);
    };
    // The mouseup that ends the focusing click would otherwise collapse
    // the selection back to a caret.
    const onMouseUp = (e: MouseEvent) => {
      if (justFocused && e.target === justFocused) e.preventDefault();
      justFocused = null;
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("mouseup", onMouseUp, true);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("mouseup", onMouseUp, true);
    };
  }, []);
}
