/** A component's draw of an object the reading is made into; `reading/` itself imports no value from outside it. */
import { useRef } from "react";
import { sameValue } from "../../same-value.ts";
import type { ReadingState } from "./reading/reading.ts";
import type { ReadingStore } from "./reading/store.ts";
import { useReadingValue } from "./reading/use-reading.ts";

/** As `useReadingValue`, for a `pick` that makes an object: the same one until what it holds differs. */
export function useReadingSame<T>(
  store: Pick<ReadingStore, "subscribe" | "snapshot">,
  pick: (reading: ReadingState) => T,
): T {
  const last = useRef<T>(undefined);
  return useReadingValue(store, (reading) => {
    const next = pick(reading);
    if (!sameValue(next, last.current)) last.current = next;
    return last.current as T;
  });
}
