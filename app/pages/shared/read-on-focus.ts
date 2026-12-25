/** A fact of this Mac that the window reads again when the person comes back to it. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The last answer of `read` and its setter: read at the start and at each `focus` of the window, never at a render. A refusal keeps
 * the last answer.
 */
export function useReadOnFocus<T>(
  read: () => Promise<T>,
): readonly [T | undefined, (answer: T) => void] {
  const [answer, setAnswer] = useState<T>();
  // `read` is new at each render of its caller: the effect is made once and calls the last one.
  const latest = useRef(read);
  useLayoutEffect(() => {
    latest.current = read;
  });
  useEffect(() => {
    const again = () => void latest.current().then(setAnswer, () => {});
    again();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, []);
  return [answer, setAnswer];
}
