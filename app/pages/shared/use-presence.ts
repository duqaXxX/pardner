/** Who is there, as a view reads it from its page's link store. */
import { useMemo, useSyncExternalStore } from "react";
import type { ThreadLink } from "../shell/state.ts";
import { type BotsPresence, botsPresence } from "./presence.ts";

/** One object while the light, the bots connected and the person's bots stay as they are. */
export function usePresence(link: {
  get(): Pick<ThreadLink, "light" | "present" | "devices">;
  subscribe(listener: () => void): () => void;
}): BotsPresence {
  const { light, present, devices } = useSyncExternalStore(link.subscribe, link.get);
  return useMemo(() => botsPresence({ light, present, devices }), [light, present, devices]);
}
