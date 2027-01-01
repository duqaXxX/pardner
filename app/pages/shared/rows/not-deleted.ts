/**
 * The words under a message whose deletion the relay refused for good (messages design 10), by the message's key: each window's root
 * provides them, a channel's block reads its own, and a list of rows places them (`notDeletedRows`).
 */
import { createContext, useMemo, useRef } from "react";
import type { ChannelsState, Device } from "../../../host-interface.ts";
import { notDeleted } from "../refused.ts";

export const NotDeleted = createContext<ReadonlyMap<string, string>>(new Map());

/** What a window's root provides: the same map until what it says differs. */
export function useNotDeleted(
  undelivered: ChannelsState["undelivered"] | undefined,
  device?: Device,
): ReadonlyMap<string, string> {
  const kept = useRef<ReadonlyMap<string, string>>(undefined);
  return useMemo(() => {
    kept.current = notDeleted(undelivered, device, kept.current);
    return kept.current;
  }, [undelivered, device]);
}
