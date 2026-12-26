import { type RefObject, useLayoutEffect, useRef } from "react";

/** Whether the element's one line of words does not fit it, with a pixel of room for the rounding of a width. */
export const isCut = (element: Element): boolean => element.scrollWidth > element.clientWidth + 1;

/**
 * Marks the element of the returned ref with `data-cut` while its one line of words does not fit it: what CSS cannot ask, and a
 * style may need (a thread window's title that is cut is no drag area, so that its tooltip shows).
 */
export function useCutMark<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  // At each render, for new words in a box of the same width; the observer is for a new width.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const mark = () => element.toggleAttribute("data-cut", isCut(element));
    mark();
    const watch = new ResizeObserver(mark);
    watch.observe(element);
    return () => watch.disconnect();
  });
  return ref;
}
