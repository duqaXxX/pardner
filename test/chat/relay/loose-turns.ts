/** What a fake `Inbound` needs for the provider to write a turn no prompt opened: the real registry over the fake outbox. */
import type { Outbox } from "../../../src/chat/relay/outbox.ts";
import { Reports } from "../../../src/chat/relay/reports.ts";
import type { Bytes, Platform } from "../../../src/protocol/platform.ts";

export const looseTurns = (self: Bytes, platform: Platform, outbox: Outbox) => ({
  reports: new Reports(
    self,
    (length) => platform.random(length),
    (channel, draft) => outbox.queue(channel, draft).catch(() => false),
  ),
  turnAtWork: () => undefined,
  cuts: () => 0,
});
