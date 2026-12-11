/** The wait for the first go of what is on screen: a channel's messages, or the board's rows. */
import { useState } from "react";

/**
 * Whether a spinner stands for `place` (a channel's id, or `board`): its first go has not `ended` and can end. With the
 * link not loaded or off line it cannot, so what is held is drawn, and then stays drawn when the link comes back. A
 * reset brings the spinner back, and so does a restart during the first go; a go that has ended stays ended through a
 * restart.
 */
export function useFirstGo(
  place: string,
  { loaded, online, ended }: { loaded: boolean; online: boolean; ended: boolean },
): boolean {
  // What was drawn while off line, which is not taken back.
  const [kept, setKept] = useState<string>();
  const waits = loaded && !ended;
  if (!loaded && kept !== undefined) setKept(undefined);
  else if (waits && !online && kept !== place) setKept(place);
  return waits && online && kept !== place;
}
