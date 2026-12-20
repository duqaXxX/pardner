/**
 * The harness of the sidebar contract on the real source (plan 2.6): each abstract change becomes the `link:reading` events that make it, told
 * to a real store, and `apply` resolves once the store has taken them. No Node import, so that the window test's page runs it too.
 */

import type { Json, Reading } from "../../../desktop/host-interface.ts";
import { fromHex, type Hex, toHex } from "../../../desktop/pages/shared/reading/ids.ts";
import { sidebarSource } from "../../../desktop/pages/shared/reading/sidebar-source.ts";
import type {
  Section,
  SidebarSource,
} from "../../../desktop/pages/shared/reading/sidebar-types.ts";
import { startReading } from "../../../desktop/pages/shared/reading/store.ts";
import type { DeletionView, MessageView } from "../../../src/protocol/index.ts";
import { fakeLink, taken } from "./fake-link.ts";
import type { Change, Harness } from "./sidebar-changes.ts";

const ALICE = new Uint8Array(32).fill(2);
const BOT = new Uint8Array(32).fill(3);

/** A delivery of `views`, as the link tells it. */
const delivered = (views: readonly (MessageView | DeletionView)[]): Reading => ({
  is: "delivered",
  views: views as unknown as Json[],
});

/** The `link:reading` event that makes each change of the contract, none for a change that changes nothing; the scenes of the shell's tests emit them. */
export function linkEvents(): (change: Change) => Reading | undefined {
  let position = 0;
  const held = new Set<Hex>();
  /** The open requests of each channel, each the one request of a thread of its own. */
  const requests = new Map<Hex, { root: Reference; request: Reference }[]>();
  let sections: Section[] = [];
  let panels: Hex | null = null;

  type Reference = { device: Uint8Array; name: Uint8Array };
  const message = (
    channel: Hex,
    kind: number,
    sender: Uint8Array,
    content: unknown,
    more: Partial<MessageView> = {},
  ): MessageView => {
    position++;
    const name = new Uint8Array(16);
    new DataView(name.buffer).setUint32(0, position);
    return {
      do: "message",
      position,
      channel: fromHex(channel),
      sender,
      name,
      epoch: new Uint8Array(32).fill(9),
      time: 1_700_000_000_000 + position,
      kind,
      blobs: [],
      again: false,
      files: [],
      text: JSON.stringify(content),
      ...more,
    };
  };
  const refOf = (view: MessageView): Reference => ({ device: view.sender, name: view.name });
  const keyOf = (ref: Reference) => toHex(ref.device) + toHex(ref.name);

  /** The messages that bring the waiting threads of `channel` to `count`. */
  function waiting(channel: Hex, count: number): MessageView[] {
    const open = requests.get(channel) ?? [];
    requests.set(channel, open);
    const views: MessageView[] = [];
    while (open.length < count) {
      const prompt = message(channel, 2, ALICE, { text: "go" }, { to: BOT });
      const root = refOf(prompt);
      const start = message(channel, 3, BOT, {}, { re: root });
      const content = { thread: keyOf(root), title: "Allow?", request: { type: "permission" } };
      const ask = message(channel, 9, BOT, content, { re: root, thread: root });
      views.push(prompt, start, ask);
      open.push({ root, request: refOf(ask) });
    }
    while (open.length > count) {
      const { root, request } = open.pop() as (typeof open)[number];
      const content = { thread: keyOf(root), withdrawn: true };
      views.push(message(channel, 11, BOT, content, { re: request, thread: root }));
    }
    return views;
  }

  const arrangement = (): Reading => ({
    is: "arrangement",
    value: {
      sections: sections.map((s) => ({
        ...s,
        channels: [...s.channels],
        parent: s.parent ?? null,
      })),
      panels,
      current: true,
      behind: false,
      notApplied: false,
    },
  });

  function eventOf(change: Change): Reading | undefined {
    switch (change.is) {
      case "add":
        if (held.has(change.channel)) return undefined;
        held.add(change.channel);
        return delivered([message(change.channel, 1, ALICE, { text: "hello" })]);
      case "remove":
      case "erase":
        // A channel leaves the model by its deletion or by a reset: there is no other way to take one out.
        held.delete(change.channel);
        requests.delete(change.channel);
        return delivered([
          { do: "deletion", channel: fromHex(change.channel), scope: "channel", covered: [] },
        ]);
      case "waiting":
        return held.has(change.channel)
          ? delivered(waiting(change.channel, change.count))
          : undefined;
      case "name":
        return {
          is: "names",
          value: { names: [{ kind: 14, target: fromHex(change.channel), name: change.name }] },
        };
      case "section": {
        const { is: _, ...section } = change;
        sections = [...sections.filter((s) => s.id !== section.id), section];
        return arrangement();
      }
      case "panels":
        panels = change.channel;
        return arrangement();
      case "startEnded":
        // No history pages in this harness: the start ends where no read will.
        return { is: "unreached" };
      case "nothing": {
        // A message that changes no count: the channel's own object is new, and nothing the sidebar reads is.
        const [first] = held;
        return delivered(first ? [message(first, 1, ALICE, { text: "more" })] : []);
      }
      case "reset":
        held.clear();
        requests.clear();
        sections = [];
        panels = null;
        return { is: "reset" };
    }
  }

  return eventOf;
}

/** A store over a fake link, its sidebar source, and the changes of the contract told as the link would tell them. */
export function linkHarness(): Harness & { readonly source: SidebarSource } {
  const link = fakeLink();
  const store = startReading(link.host, { messages: true, pages: true });
  const eventOf = linkEvents();
  // The contract's channels are read: nothing of them is on its way, after a reset too.
  const read: Reading = { is: "coming", value: { do: "coming", all: false, channels: [] } };
  link.reading(read);
  return {
    source: sidebarSource(store),
    async apply(change) {
      const event = eventOf(change);
      if (event) await taken(link, store, event);
      if (change.is === "reset") await taken(link, store, read);
    },
  };
}
