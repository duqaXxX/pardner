/**
 * Every request of the link to its handler (P1 design 3.1). The controllers each give the
 * handlers of their own requests, so a unit fills its file and this table stays as it is: a request
 * with no handler is a type error here.
 */
import type { ArgOf, LinkChannel, Results } from "../host-interface.ts";
import { createChannels } from "./channels.ts";
import { createDevices } from "./devices.ts";
import { createPairing, type LinkEnvironment, type Pairing } from "./pairing.ts";
import { createPush } from "./push.ts";

/**
 * One handler per request of `C`. `argument` passed the contract's shape twice (`null` in the type
 * means none is sent); `window` is the id of the window that asked, which only a replay uses. A
 * throw is answered to the page as a fault, with no word of it.
 */
export type Handlers<C extends LinkChannel> = {
  readonly [K in C]: (argument: ArgOf<K>, window: number) => Results[K] | Promise<Results[K]>;
};

export function createLink(env: LinkEnvironment): {
  pairing: Pairing;
  table: Handlers<LinkChannel>;
} {
  const pairing = createPairing(env);
  // Each hangs its hooks on the pairing here, before it is launched.
  const devices = createDevices(pairing.core);
  const channels = createChannels(pairing.core);
  const push = createPush(pairing.core);
  return {
    pairing,
    table: {
      ...pairing.handlers,
      ...devices.handlers,
      ...channels.handlers,
      ...push.handlers,
      "link:sync": (_, window) => env.hub.sync(window),
    },
  };
}
