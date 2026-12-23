/** The `Done` rows a list of sessions shows, and their asking from the history. */
import { useEffect, useState } from "react";
import type { History } from "../../shared/reading/history.ts";

/**
 * The rows of `Done` asked for, none while it is folded (folded again each time the list is shown anew), and the setter of that
 * count. Asked again when a channel listed meanwhile takes the floor away (`lacksFloor`): its first page is read for `Done` to show.
 */
export function useShownDone(pages: History | undefined, lacksFloor: boolean) {
  const [shownDone, setShownDone] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the floor lost is what asks again
  useEffect(() => {
    if (!pages || shownDone === 0) return;
    pages.wantDone(shownDone);
    return () => pages.wantDone(0);
  }, [pages, shownDone, lacksFloor]);
  return [shownDone, setShownDone] as const;
}
