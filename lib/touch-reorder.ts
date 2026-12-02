// Finger/pen drag-to-reorder for exercise cards. The browser's own
// drag-and-drop (draggable + onDragStart) is fine with a mouse but
// barely works on a tablet - it needs a long hold and often scrolls the
// page instead. This takes over for touch/pen only: press the ⠿ handle
// and slide, the card under your finger is outlined, the list scrolls
// when you near the top/bottom edge, and letting go drops it there.
//
// Cards opt in with data-reorder-index={i} on their outer element; the
// handle calls startTouchReorder from onPointerDown and needs
// touch-action: none so the browser doesn't scroll instead.

import type React from "react";

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight) return n;
  }
  return null;
}

export function startTouchReorder(e: React.PointerEvent, onReorderTo: ((toIndex: number) => void) | undefined) {
  if (e.pointerType === "mouse" || !onReorderTo) return; // mouse keeps the normal drag
  const fromCard = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-reorder-index]");
  if (!fromCard) return;
  e.preventDefault();
  e.stopPropagation();

  const scroller = scrollParent(fromCard);
  let target: HTMLElement | null = null;
  let lastY = e.clientY;
  fromCard.style.opacity = "0.5";

  const setTarget = (el: HTMLElement | null) => {
    if (el === target) return;
    if (target) target.style.outline = "";
    target = el;
    if (target) target.style.outline = "2px solid var(--accent)";
  };
  const findTarget = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-reorder-index]") ?? null;
    setTarget(el && el !== fromCard ? el : null);
  };

  // Keep scrolling while the finger rests near an edge.
  const edgeTimer = window.setInterval(() => {
    const top = scroller ? scroller.getBoundingClientRect().top : 0;
    const bottom = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
    const step = lastY < top + 90 ? -14 : lastY > bottom - 90 ? 14 : 0;
    if (!step) return;
    if (scroller) scroller.scrollBy(0, step);
    else window.scrollBy(0, step);
  }, 30);

  const onMove = (ev: PointerEvent) => {
    ev.preventDefault();
    lastY = ev.clientY;
    findTarget(ev.clientX, ev.clientY);
  };
  const finish = (drop: boolean) => {
    window.clearInterval(edgeTimer);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    fromCard.style.opacity = "";
    const to = target ? Number(target.dataset.reorderIndex) : null;
    setTarget(null);
    if (drop && to != null && Number.isFinite(to)) onReorderTo(to);
  };
  const onUp = () => finish(true);
  const onCancel = () => finish(false);
  window.addEventListener("pointermove", onMove, { passive: false });
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
}
