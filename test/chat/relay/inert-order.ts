import { Order } from "../../../src/chat/relay/order.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";

/** A tracker that reads nothing and drops nothing, for a test that builds the provider or `Inbound` over a stub outbox. */
export const inertOrder = (self: Bytes) =>
  new Order({ self, open: () => undefined, dropped: () => false });
