/**
 * The rig of `removal-stop.test.ts` (design 2026-12-22, M2): `Inbound` over the sequence of `inbound-rig.ts`, with the
 * real core behind it (the flows of `MessagesWorld` over the memory chat and the plain agent), so that what a removal stops
 * is stopped in a real session. Two apps own the bot: `app`, which a test removes, and `other`.
 */
import type { TestContext } from "node:test";
import { referenceOf, toHex } from "../../../src/chat/relay/hex.ts";
import type {
  ChatInbound,
  InboundMessage,
  StopOptions,
  ThreadRef,
} from "../../../src/chat/seam.ts";
import type { Draft } from "../../../src/protocol/outbox.ts";
import type { Out } from "../../../src/protocol/reading.ts";
import { MessagesWorld } from "../../core/flows/messages-world.ts";
import { Party } from "../../protocol/sequence.ts";
import type { PlainAgent } from "../../support/plain-agent.ts";
import { E1, inc, rig } from "./inbound-rig.ts";

export async function removalRig(t: TestContext, options: { agent?: PlainAgent } = {}) {
  const r = rig();
  const other = new Party();
  r.bot.owns(r.app, other);
  const world = await MessagesWorld.make(t, options.agent ? { agent: options.agent } : {});
  /** The threads the provider was asked to write the line of a removal's stop in. */
  const told: string[] = [];
  /** What `Inbound` asked the core to stop, and how. */
  const stops: { thread: string; options: StopOptions | undefined }[] = [];
  /** The core as the relay chat reaches it: its channel is the world's, the thread ids are the ones `Inbound` made. */
  const stopping = { gate: undefined as Promise<void> | undefined };
  const core = {
    ...r.target,
    message: (m: InboundMessage) => {
      const ref = { channel: world.channel, thread: m.ref.thread };
      world.chat.adopt(ref);
      return world.inbound.message({ ...m, ref });
    },
    stop: async (ref: ThreadRef, stopOptions?: StopOptions) => {
      stops.push({ thread: ref.thread, options: stopOptions });
      await stopping.gate;
      return world.inbound.stop({ channel: world.channel, thread: ref.thread }, stopOptions);
    },
  } as unknown as ChatInbound;
  r.inbound.start(core, async (ref) => {
    told.push(ref.thread);
  });
  /** The reading says the log removed these devices. */
  const removed = (...devices: Party[]) =>
    r.inbound.take({
      do: "removed",
      devices: devices.map((d) => d.id),
      position: r.seq.items.length,
    } as Out);
  /** `from`'s prompt, written to the sequence: its thread's id (a top-level prompt's own, or the root `thread` names). */
  const promptFrom = (from: Party, content: object, root?: string) => {
    const { thread, ...body } = { ...content, ...(root ? { thread: root } : {}) } as {
      thread?: string;
    };
    const item = from.say({
      kind: 2,
      to: r.bot.id,
      thread: thread === undefined ? undefined : referenceOf(thread),
      content: JSON.stringify(body),
    });
    from.flush(r.seq, E1, inc);
    return thread ?? toHex(from.id) + toHex(item.name);
  };
  /** The kinds of what `Inbound` queued, in order, and for each notice the prompt it names. */
  const notices = (kind: number) =>
    r.queued.filter((q) => q.draft.kind === kind).map((q) => q.draft as Draft);
  return {
    ...r,
    other,
    world,
    core,
    told,
    stops,
    /** A stop waits for this to settle: the window in which a message of an active device arrives. */
    stopping,
    removed,
    promptFrom,
    notices,
    /** The thread `thread` as the core sees it. */
    ref: (thread: string): ThreadRef => ({ channel: world.channel, thread }),
  };
}
