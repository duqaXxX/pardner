/**
 * The window's answer store (plan 4, "Answer store"): the entry of each request touched, by channel and request, and the one place that sends
 * an answer. It lives above the panel, which unmounts on close: a thread's card, the board's popover and its buttons read the same entry.
 * No DOM here.
 */

import type {
  ChannelsState,
  Device,
  DevicesState,
  HostApi,
  Sent,
} from "../../../host-interface.ts";
import type { Message } from "../../shared/reading/message.ts";
import { callEach, type ReadingStore } from "../../shared/reading/store.ts";
import type { Answer } from "./card.ts";
import { type AnswerEntry, NEW_ENTRY } from "./entry.ts";
import { type CardWorld, noteListed, press, replyOf, sendEnded } from "./state.ts";

export interface AnswerSources {
  readonly host: Pick<HostApi, "send">;
  /** The device a refusal's line names; the Mac where none. */
  readonly device?: Device;
  readonly reading: Pick<ReadingStore, "subscribe" | "snapshot">;
  /** The window's store of the link: its devices and its channels' state. */
  readonly link: {
    get(): {
      readonly devices?: DevicesState | undefined;
      readonly channels?: ChannelsState | undefined;
    };
    subscribe(listener: () => void): () => void;
  };
}

export interface Answers {
  readonly reading: AnswerSources["reading"];
  readonly link: AnswerSources["link"];
  /** What the owner chose on `request` and how its answer goes; `NEW_ENTRY` while untouched. One value until it changes. */
  entry(request: Message): AnswerEntry;
  /** What `cardState` and `cardBody` read of `request`, as it is now. */
  world(request: Message): CardWorld;
  /** Told of each change of an entry; the reading and the link are heard from their own stores. */
  subscribe(listener: () => void): () => void;
  /** A change of the owner's choices. */
  change(request: Message, to: (entry: AnswerEntry) => AnswerEntry): void;
  /** One press of a button that sends `answer`: nothing for a button with none, a card with no buttons or an answer on its way. */
  press(request: Message, answer: Answer | undefined): void;
  /** Forgets every entry: the pairing they were made in is over. */
  drop(): void;
}

// Both are hex of a fixed length, so the two joined name one request.
const keyOf = (request: Message): string => request.channel + request.key;

/** The store of one window; it hears the link for its whole life. */
export function createAnswers({ host, reading, link, device }: AnswerSources): Answers {
  const held = new Map<string, { request: Message; entry: AnswerEntry }>();
  const listeners = new Set<() => void>();
  const entry = (request: Message) => held.get(keyOf(request))?.entry ?? NEW_ENTRY;
  const world = (request: Message): CardWorld => ({
    reading: reading.snapshot().reading,
    request,
    devices: link.get().devices,
    channels: link.get().channels,
    entry: entry(request),
  });
  // Every listener hears it, whichever one threw.
  const tell = () => callEach([...listeners]);
  const put = (request: Message, next: AnswerEntry) => {
    if (next === entry(request)) return;
    held.set(keyOf(request), { request, entry: next });
    tell();
  };
  // On every change of the link, and so on every `link:channels`, for the cards not drawn too: the outbox names a queued answer once.
  // Each entry on its own: one whose change makes a listener throw does not leave the others unnoted.
  link.subscribe(() => {
    const noting = [...held.values()].map(({ request }) => () => {
      put(request, noteListed(world(request)));
    });
    callEach(noting);
  });
  return {
    reading,
    link,
    entry,
    world,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    change: (request, to) => put(request, to(entry(request))),
    press(request, answer) {
      const next = press(world(request), answer);
      if (!answer || !next) return;
      const ended = (sent: Sent | undefined) => {
        // A dropped store, or a press made since: the call's end is no longer anyone's.
        if (entry(request).send !== next.send) return;
        // Each on its own: a listener that throws on the first does not leave the answer unnoted by the outbox.
        callEach([
          () => put(request, sendEnded(entry(request), sent, device)),
          // The outbox may have named it before the call answered.
          () => put(request, noteListed(world(request))),
        ]);
      };
      try {
        put(request, next);
      } finally {
        // A listener that threw says nothing of the answer: the entry holds it, and it is sent.
        void host
          .send({ message: replyOf(world(request), answer) })
          .then(ended, () => ended(undefined));
      }
    },
    drop() {
      held.clear();
      tell();
    },
  };
}
