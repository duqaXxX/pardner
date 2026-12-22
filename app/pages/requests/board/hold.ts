/**
 * A press never answers a request that just came under the pointer: when the waiting rows change, by one that left, joined or
 * now asks something else, every row's answers are off for `HOLD_MS`. No geometry is read: any change of the list may move a row.
 */
import { useEffect, useState } from "react";
import type { Row } from "./rows.ts";

const HOLD_MS = 500;

/** Whether the answers of the list that draws `waiting` are off, from the render that first draws a change of those rows. */
export function useHold(waiting: readonly Row[]): boolean {
  const drawn = JSON.stringify(waiting.map((row) => [row.place, row.request?.key]));
  const [held, setHeld] = useState({ drawn: "[]", holds: false });
  // Set while rendering, so that no frame shows a moved row with live buttons.
  if (held.drawn !== drawn) setHeld({ drawn, holds: waiting.length > 0 });
  useEffect(() => {
    if (!held.holds) return;
    const timer = setTimeout(() => setHeld((now) => ({ ...now, holds: false })), HOLD_MS);
    return () => clearTimeout(timer);
  }, [held]);
  return held.holds;
}
