import { Store } from "../../../src/chat/relay/store.ts";
import type { Decision } from "../../../src/protocol/bot-reader.ts";

/** The decisions on disk: `store.lists` is the reader's own map, which holds more than what was stored. */
export const storedDecisions = (store: Store): Map<string, Decision> =>
  Store.open(store.directory, store.saved).lists.decided;
