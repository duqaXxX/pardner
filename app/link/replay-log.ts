/**
 * The link's copy of what its pages were told (P1 design 2.8), for a window opened late or reloaded: `link:sync` replays it to that
 * window alone, since the main process keeps neither of the two text events. It holds what a page's reading is made of and no more, so
 * that its size is the paging's: a message a deletion or a drop took is gone from it, and its text with it. Pure: no Electron, no I/O.
 */
import { toHex } from "../../src/protocol/bytes.ts";
import type {
  ChannelBackView,
  DeletionView,
  MessageView,
  NameShown,
  View,
} from "../../src/protocol/index.ts";
import { head, rowOf } from "../../src/protocol/items.ts";
import type { Json, Reading } from "../host-interface.ts";

type Said = Exclude<View, MessageView | DeletionView | ChannelBackView>;
/** An event that carries one effect of the protocol, kept as it came. */
type Valued = Extract<Reading, { value: Json }>;

interface Held {
  /** A copy, so that nothing of a message gone is held. */
  readonly id: Uint8Array;
  /** By position: a message delivered again takes its own place. */
  readonly messages: Map<number, MessageView>;
}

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
      ...head("text"),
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
  /** The `names` effect tells what changed, so the names are merged by row and target. */
  readonly #names = new Map<string, NameShown>();
  readonly #profiles = new Map<string, Valued>();
  readonly #usages = new Map<string, Valued>();
  #arrangement: Valued | undefined;
  #profileWrite: Valued | undefined;
  /** `loaded`, `settled`, `states` and `unreached`, in the order each was last heard. */
  readonly #marks = new Set<"loaded" | "settled" | "states" | "unreached">();
  /**
   * Each channel's newest position: what `loaded` carried, raised by every message told since. A window opened late is told of nothing below
   * it as new (whole-threads design 4).
   */
  readonly #heads = new Map<string, number>();
  /** Where the pass that led to the last `loaded` ended. */
  #passed: unknown;
  /** The newest `coming`. */
  #coming: Reading | undefined;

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
        this.#heads.clear();
        this.#passed = this.#coming = undefined;
        break;
      case "delivered":
        for (const view of event.views) this.#view(view as unknown as View);
        break;
      case "dropped": {
        const { channel, gone } = event.value as unknown as {
          channel: Uint8Array;
          gone: DeletionView["covered"];
        };
        // The bots' states of the channel stay through a drop, as a page keeps them.
        this.#remove(channel, gone, true);
        break;
      }
      case "names":
        for (const name of (event.value as unknown as { names: NameShown[] }).names)
          this.#names.set(`${name.row} ${toHex(name.target)}`, name);
        break;
      case "profile":
        this.#profiles.set(toHex((event.value as { bot: Uint8Array }).bot), event);
        break;
      case "usage":
        this.#usages.set(toHex((event.value as { bot: Uint8Array }).bot), event);
        break;
      case "arrangement":
        this.#arrangement = event;
        break;
      case "profile-write":
        this.#profileWrite = event;
        break;
      case "coming":
        this.#coming = event;
        break;
      case "loaded": {
        const { heads, passed } = (event.value ?? {}) as unknown as {
          heads?: ReadonlyMap<string, number>;
          passed?: ReadonlyMap<string, number>;
        };
        for (const [channel, position] of heads ?? []) this.#raise(channel, position);
        this.#passed = passed;
        this.#marks.delete(event.is);
        this.#marks.add(event.is);
        break;
      }
      case "reached":
        // What said that no read ends: a failed dial, and a refusal or a newer entry the link dialled again after.
        this.#marks.delete("unreached");
        this.#said.delete("refused");
        this.#said.delete("update-needed");
        break;
      case "settled":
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
      ...(this.#coming ? [this.#coming] : []),
      // Last: a page asks its first history at `loaded`, over the messages it already holds.
      ...[...this.#marks].map((is) =>
        is === "loaded"
          ? {
              is,
              value: {
                do: is,
                heads: new Map(this.#heads),
                passed: this.#passed,
              } as unknown as Json,
            }
          : { is },
      ),
    ];
  }

  #view(view: View): void {
    if (view.do === "message") {
      const key = toHex(view.channel);
      const held = this.#channels.get(key) ?? {
        id: new Uint8Array(view.channel),
        messages: new Map<number, MessageView>(),
      };
      this.#channels.set(key, held);
      held.messages.set(view.position, view);
      this.#raise(key, view.position);
    } else if (view.do === "channel-back") {
      const key = toHex(view.channel);
      this.#erased.delete(key);
      // Held with no message until one is told: a page holds it again the same way.
      if (!this.#channels.has(key))
        this.#channels.set(key, { id: new Uint8Array(view.channel), messages: new Map() });
    } else if (view.do !== "deletion") {
      // A `changed` incarnation asks the start set again: a `loaded`, a `settled` and a `states` heard before it say nothing of this one.
      if (view.do === "incarnation" && view.changed) {
        this.#marks.delete("loaded");
        this.#marks.delete("settled");
        this.#marks.delete("states");
        // And everything is on its way again, at positions that may be lower than the ones before.
        this.#heads.clear();
        this.#coming = {
          is: "coming",
          value: { do: "coming", all: true, channels: [] } as unknown as Json,
        };
      }
      this.#said.set(view.do, view);
    } else if (view.scope === "channel") {
      this.#channels.delete(toHex(view.channel));
      this.#erased.set(toHex(view.channel), view);
    } else this.#remove(view.channel, view.covered, false);
  }

  #raise(channel: string, position: number): void {
    if (position > (this.#heads.get(channel) ?? -1)) this.#heads.set(channel, position);
  }

  #remove(channel: Uint8Array, refs: DeletionView["covered"], keepingStates: boolean): void {
    const messages = this.#channels.get(toHex(channel))?.messages;
    if (!messages) return;
    const gone = new Set(refs.map((ref) => toHex(ref.device) + toHex(ref.name)));
    for (const [position, m] of messages)
      if (gone.has(toHex(m.sender) + toHex(m.name)) && !(keepingStates && rowOf(m) === "channel"))
        messages.delete(position);
  }
}
