import { useCallback, useRef, type PointerEvent } from 'react';

/** Pointer handlers that move a card's sheen (the `.sheen` class) to follow the cursor, once per frame. */
export function useSheen<T extends HTMLElement = HTMLElement>() {
  const frame = useRef(0);
  const onPointerMove = useCallback((e: PointerEvent<T>) => {
    if (e.pointerType !== 'mouse') return;
    const el = e.currentTarget, x = e.clientX, y = e.clientY;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${x - r.left}px`);
      el.style.setProperty('--my', `${y - r.top}px`);
    });
  }, []);
  return { onPointerMove };
}
