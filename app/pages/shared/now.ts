/** The time as a view counts it. */
import { useEffect, useReducer } from "react";

/**
 * `Date.now()` at each draw; with `interval`, the view draws again every `interval` milliseconds while it is mounted, and no timer
 * stays after it.
 */
export function useNow(interval?: number): number {
  const [, beat] = useReducer((beats: number) => beats + 1, 0);
  useEffect(() => {
    if (interval === undefined) return;
    const timer = setInterval(beat, interval);
    return () => clearInterval(timer);
  }, [interval]);
  return Date.now();
}
