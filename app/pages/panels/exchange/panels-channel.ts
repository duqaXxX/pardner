/**
 * The hidden Panels channel: one channel of the person's alone, found or made the first time a panel
 * asks for it and named in the arrangement beside the sections, through which the panels' requests and answers travel so that no other
 * member of a channel holds their key. The main window finds or makes it, and gives an issue window the resolved channel. A thread's window
 * (#115) holds an exchange too, and makes no channel: its files and calls' paths are asked in their own channel, and what an agent's view
 * asks (#617) in the Panels channel already made (`namedChannel`), as the phone's page asks it.
 */
import { type HostApi, PANELS_NAME, type Results } from "../../../host-interface.ts";
import type { Channel } from "../../shared/reading/channel.ts";
import type { History } from "../../shared/reading/history.ts";
import { type Hex, refKey } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";

/** The sentences a panel shows in place of its content while there is no channel to ask through. */
export const PANELS_WORDS = {
  notRead: "Pardner is still reading your channels. Try again in a moment.",
  notMade: "Pardner could not set up the channel it asks your bot through. Try again in a moment.",
} as const;

/** What a word's answer says where no Mac has made the channel yet: the phone and a thread's window make none. */
export const ANSWERS_UNMADE = "Open Pardner on your Mac once.";

/** Where a panel's request goes: the Panels channel, or the sentence the panel shows instead. */
export type PanelsTarget =
  | { readonly is: "channel"; readonly channel: Hex }
  | { readonly is: "unavailable"; readonly sentence: string };

/** What the exchange asks before it sends. */
export interface PanelsGate {
  target(): Promise<PanelsTarget>;
  /** Whether a request may go to `channel` now: it is the Panels channel and the person is still its one member. */
  allows(channel: Hex): Promise<boolean>;
}

/**
 * The gate of a window that is given its Panels channel and makes none (a New issue window): that channel alone, while the person is
 * its one member.
 */
export const givenChannel = (host: Pick<HostApi, "aloneIn">, channel: Hex): PanelsGate => ({
  target: async () => ({ is: "channel", channel }),
  // A link that cannot answer is a no.
  allows: async (asked) =>
    asked === channel && (await host.aloneIn({ channel }).catch(() => false)),
});

/**
 * The gate of a page that makes no channel, a thread's own window and the phone's: the Panels channel the arrangement names, while
 * the person is its one member; with none named, `sentence` stands in place of the content.
 */
export const namedChannel = (
  host: Pick<HostApi, "aloneIn">,
  reading: Pick<ReadingStore, "snapshot">,
  sentence: string,
): PanelsGate => {
  const named = () => reading.snapshot().reading.arrangement.panels;
  return {
    target: async () => {
      const channel = named();
      return channel ? { is: "channel", channel } : { is: "unavailable", sentence };
    },
    allows: async (asked) => asked === named() && givenChannel(host, asked).allows(asked),
  };
};

/** Whether `m` is a panel's request or a click that opens a file, and not a `set` or a `stop`. */
const asksPanel = ({ row, body }: Message) =>
  row === "control" && body.is === "control" && (body.panel !== undefined || body.do === "open");

/**
 * Whether what the reading holds of `channel` is panel traffic alone: its name (a light start delivers a channel not shown nothing else),
 * panel requests, and what bots said to those held or in `late`, the ones this window deleted: a bot's late reply to one is panel
 * traffic still. An answer names a start of the request, any bot's, and a request is any device's (an earlier pairing of this Mac
 * among them). What is not known to be panel traffic counts as an ordinary message, and a channel with none read is panel traffic alone.
 */
export const holdsOnlyPanelMessages = (channel: Channel, late: ReadonlySet<string>): boolean => {
  const starts = new Map(
    channel.messages.flatMap((m) =>
      m.row === "started" && m.re ? [[m.key, refKey(m.re)] as const] : [],
    ),
  );
  return channel.messages.every((m) => {
    if (m.row === "channel-name" || asksPanel(m)) return true;
    if (!m.re || (m.row !== "started" && m.row !== "not-run" && m.row !== "control-answer"))
      return false;
    const re = refKey(m.re);
    const request = starts.get(re) ?? re;
    // A control of the channel that asks no panel is an ordinary message itself, so what answers it need not be told apart.
    return channel.controls.has(request) || late.has(request) || late.has(re);
  });
};

export interface PanelsDeps {
  readonly host: Pick<HostApi, "createChannel" | "arrange" | "aloneIn" | "ownAloneNamed">;
  /** `pages` reads a candidate's history; with none, no channel is taken on a history that was not read. */
  readonly reading: Pick<ReadingStore, "snapshot"> & {
    readonly pages?: Pick<History, "loadChannel">;
  };
  /** The keys of the requests the window deleted whose bots may still answer. */
  readonly late: () => ReadonlySet<string>;
  /** How long a creation answered `busy` (another one of the person's is pending) waits, and how many times it is asked. */
  readonly retryMs?: number;
  readonly attempts?: number;
}

/** Resolves the hidden channel the panel requests go in, finding it or making it once. */
export function panelsChannel({
  host,
  reading,
  late,
  retryMs = 2000,
  attempts = 5,
}: PanelsDeps): PanelsGate {
  /** The channel this window made or last used, kept also once the arrangement names another: a write of the field can lose to a sections edit of another Mac, and `allows` still checks the person is alone in it. */
  let used: Hex | undefined;
  let running: Promise<PanelsTarget> | undefined;
  const state = () => reading.snapshot().reading;

  // A link that cannot answer is a no.
  const alone = async (channel: Hex): Promise<boolean> => {
    try {
      return await host.aloneIn({ channel });
    } catch {
      return false;
    }
  };

  const write = async (channel: Hex): Promise<void> => {
    try {
      await host.arrange({ act: { is: "panels", channel } });
    } catch {
      // The next resolution writes it.
    }
  };

  const take = async (channel: Hex): Promise<PanelsTarget> => {
    used = channel;
    await write(channel);
    return { is: "channel", channel };
  };

  /** Whether what the reading holds of `channel` rules it out: a bot bound in it, or a message that is no panel traffic. */
  const turnsDown = (channel: Hex): boolean => {
    const held = state().channels.get(channel);
    return !!held && (held.bound.size > 0 || !holdsOnlyPanelMessages(held, late()));
  };

  const read = async (channel: Hex): Promise<boolean> => {
    try {
      return (await reading.pages?.loadChannel(channel, () => turnsDown(channel))) ?? false;
    } catch {
      return false;
    }
  };

  /**
   * The channel of the Panels shape the person already has, so that none is made twice when the name is lost. The shape: named `panels`,
   * made by the person, the person its one member (what `ownAloneNamed` lists, asked again by `alone`), no bot bound in it, and no
   * ordinary message. The reading's silence proves nothing, so the history of a channel it holds is read until an ordinary message turns
   * up or its first is held. A history that cannot be read does not end the search; with none taken, it is a reason to try again, never to
   * make another channel. Of several the lowest id, the same on every Mac.
   */
  async function existing(): Promise<PanelsTarget | undefined> {
    const found = await host.ownAloneNamed({ name: PANELS_NAME });
    let unread = false;
    for (const candidate of [...found].sort()) {
      if (!(await alone(candidate))) continue;
      // The reading is looked at after the last await: a message it took while the link answered counts.
      if (turnsDown(candidate)) continue;
      // A channel the reading holds no message of is the one being created: it has none.
      const held = () => state().channels.has(candidate);
      if (held()) {
        if (!(await read(candidate))) {
          unread = true;
          continue;
        }
        // The read awaited the link, so the person may no longer be alone in the channel, and its entry may be gone.
        if (!(await alone(candidate)) || !held() || turnsDown(candidate)) continue;
      }
      return take(candidate);
    }
    return unread ? { is: "unavailable", sentence: PANELS_WORDS.notRead } : undefined;
  }

  async function make(): Promise<PanelsTarget> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      let made: Results["channels:create"];
      try {
        made = await host.createChannel({ name: PANELS_NAME, quiet: true });
      } catch {
        break;
      }
      if (made.is === "created") return take(made.channel);
      // No other refusal is asked again. A creation not saved is lost with the connection its store failure stops.
      if (made.is !== "refused" || made.why !== "busy") break;
      if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
    return { is: "unavailable", sentence: PANELS_WORDS.notMade };
  }

  async function resolve(): Promise<PanelsTarget> {
    const shown = state().arrangement;
    for (const known of [shown.panels, used]) {
      if (known === undefined || !(await alone(known))) continue;
      used = known;
      // The field is written again where it was lost.
      if (shown.current && shown.panels !== known) await write(known);
      return { is: "channel", channel: known };
    }
    // Looked for and made only once every change of the arrangement is read, so that a field still to come is not made twice or named over.
    if (!shown.current) return { is: "unavailable", sentence: PANELS_WORDS.notRead };
    try {
      return (await existing()) ?? (await make());
    } catch {
      return { is: "unavailable", sentence: PANELS_WORDS.notRead };
    }
  }

  return {
    // Calls that overlap share one resolution.
    target() {
      running ??= resolve().finally(() => {
        running = undefined;
      });
      return running;
    },
    async allows(channel) {
      if (channel !== state().arrangement.panels && channel !== used) return false;
      return alone(channel);
    },
  };
}
