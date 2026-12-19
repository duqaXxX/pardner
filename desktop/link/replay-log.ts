/**
 * The link's copy of what its pages were told (P1 design 2.8), for a window opened late or reloaded: `link:sync` replays it to that
 * window alone, since the main process keeps neither of the two text events. It holds what a page's reading is made of and no more, so
 * that its size is the paging's: a message a deletion or a drop took is gone from it, and its text with it. Pure: no Electron, no I/O.
 */
import type { DeletionView, MessageView, NameShown, View } from "../../src/protocol/index.ts";
import type { Json, Reading } from "../host-interface.ts";

type Said = Exclude<View, MessageView | DeletionView>;
/** An event that carries one effect of the protocol, kept as it came. */
type Valued = Extract<Reading, { value: Json }>;

interface Held {
  /** A copy, so that nothing of a message gone is held. */
  readonly id: Uint8Array;
  /** By position: a message delivered again takes its own place. */
  readonly messages: Map<number, MessageView>;
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

/**
 * What makes a page hold a channel with no message, as a window that saw its messages go does: a message with nothing in it, then the
 * deletion of that message. No view says "an empty channel", and the sidebar lists the channels a page holds.
 */
function emptied(channel: Uint8Array): View[] {
  const device = new Uint8Array(32);
  const name = new Uint8Array(16);
  return [
    {
      do: "message",
      position: 0,
      channel,
      sender: device,
      name,
      epoch: device,
      time: 0,
      kind: 1,
      blobs: [],
      again: false,
    },
    { do: "deletion", channel, scope: "messages", covered: [{ device, name }] },
  ];
}

export class ReplayLog {
  readonly #channels = new Map<string, Held>();
  /** The channels deleted whole: a page keeps them apart from the channels it never had. */
  readonly #erased = new Map<string, DeletionView>();
  /** The newest of each other thing the link says of itself (`rest`, `refused`...): a page reads that it was said, never how often. */
  readonly #said = new Map<Said["do"], Said>();
  /** The `names` effect tells what changed, so the names are merged by kind and target. */
  readonly #names = new Map<string, NameShown>();
  readonly #profiles = new Map<string, Valued>();
  readonly #usages = new Map<string, Valued>();
  #arrangement: Valued | undefined;
  #profileWrite: Valued | undefined;
  /** `loaded`, `states` and `unreached`, in the order each was last heard. */
  readonly #marks = new Set<"loaded" | "states" | "unreached">();

  /** Takes one event as it is told to the pages. A `page` and a `found` answer one page's own ask: they are never kept. */
  take(event: Reading): void {
    switch (event.is) {
      case "reset":
        this.#channels.clear();
        this.#erased.clear();
        this.#said.clear();
        this.#names.clear();
        this.#profiles.clear();
        this.#usages.clear();
        this.#arrangement = this.#profileWrite = undefined;
        this.#marks.clear();
        break;
      case "delivered":
        for (const view of event.views) this.#view(view as unknown as View);
        break;
      case "dropped": {
        const { channel, gone } = event.value as unknown as {
          channel: Uint8Array;
          gone: DeletionView["covered"];
        };
        // The states of the bots (kind 8) stay through a drop, as a page keeps them.
        this.#remove(channel, gone, true);
        break;
      }
      case "names":
        for (const name of (event.value as unknown as { names: NameShown[] }).names)
          this.#names.set(`${name.kind} ${hex(name.target)}`, name);
        break;
      case "profile":
        this.#profiles.set(hex((event.value as { bot: Uint8Array }).bot), event);
        break;
      case "usage":
        this.#usages.set(hex((event.value as { bot: Uint8Array }).bot), event);
        break;
      case "arrangement":
        this.#arrangement = event;
        break;
      case "profile-write":
        this.#profileWrite = event;
        break;
      case "loaded":
      case "states":
      case "unreached":
        this.#marks.delete(event.is);
        this.#marks.add(event.is);
        break;
    }
  }

  /** What a window is told to hold what a window that heard every event holds: a `reset`, then the log. */
  replay(): Reading[] {
    const views: View[] = [
      // Before the messages: one of a deleted channel that is held came after its deletion.
      ...this.#erased.values(),
      ...[...this.#channels.values()].flatMap(({ id, messages }) =>
        messages.size === 0
          ? emptied(id)
          : [...messages.values()].sort((a, b) => a.position - b.position),
      ),
      ...this.#said.values(),
    ];
    const names = { do: "names", names: [...this.#names.values()] };
    return [
      { is: "reset" },
      ...(this.#names.size > 0 ? [{ is: "names" as const, value: names as unknown as Json }] : []),
      ...(this.#arrangement ? [this.#arrangement] : []),
      ...(this.#profileWrite ? [this.#profileWrite] : []),
      ...this.#profiles.values(),
      ...this.#usages.values(),
      ...(views.length > 0
        ? [{ is: "delivered" as const, views: views as unknown as Json[] }]
        : []),
      // Last: a page asks its first history at `loaded`, over the messages it already holds.
      ...[...this.#marks].map((is) => ({ is })),
    ];
  }

  #view(view: View): void {
    if (view.do === "message") {
      const key = hex(view.channel);
      const held = this.#channels.get(key) ?? {
        id: new Uint8Array(view.channel),
        messages: new Map<number, MessageView>(),
      };
      this.#channels.set(key, held);
      held.messages.set(view.position, view);
    } else if (view.do !== "deletion") {
      // A new incarnation asks the start set again: a `loaded` and a `states` heard before it say nothing of this one.
      if (view.do === "incarnation" && view.changed) {
        this.#marks.delete("loaded");
        this.#marks.delete("states");
      }
      this.#said.set(view.do, view);
    } else if (view.scope === "channel") {
      this.#channels.delete(hex(view.channel));
      this.#erased.set(hex(view.channel), view);
    } else this.#remove(view.channel, view.covered, false);
  }

  #remove(channel: Uint8Array, refs: DeletionView["covered"], keepingStates: boolean): void {
    const messages = this.#channels.get(hex(channel))?.messages;
    if (!messages) return;
    const gone = new Set(refs.map((ref) => hex(ref.device) + hex(ref.name)));
    for (const [position, m] of messages)
      if (gone.has(hex(m.sender) + hex(m.name)) && !(keepingStates && m.kind === 8))
        messages.delete(position);
  }
}
