/**
 * A thread's status (thread state design 4): the `Status` entry of a menu, which writes what is picked, and the tag that says it. The entry
 * holds the four values, the current one checked; another one picked is written through `channels:send` and the app's outbox, shown in
 * place of the read value until it is read back. The tag says `To verify`, `To publish` or `Done`, and nothing for `Active`. A pick the link or the relay
 * refuses says `Not saved.` beside the tag (alone on the board, whose rows draw no tag), and the refused item is acknowledged. What was said outlives the tag: a row that moves to
 * another group and a thread the filter hides draw it anew.
 * The entry is off while the thread's newest state does not read here. The bot has no part in it.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { ChannelsState, HostApi, MenuItem } from "../../../host-interface.ts";
import type { ReadMarks } from "../../requests/board/read-marks.ts";
import { WORK_STATES } from "../reading/field-content.ts";
import type { Hex } from "../reading/ids.ts";
import type { ReadingStore } from "../reading/store.ts";
import { isSession } from "../reading/thread.ts";
import {
  pendingPicks,
  refusedStates,
  STATE_WORDS,
  stateItems,
  stateMessage,
  stateView,
} from "./state.ts";
import "./control.css";

/** What a state is written through: the calls that send and acknowledge, and the link's channels, whose outbox holds a pick on its way. */
export interface StateSources {
  readonly host: Pick<HostApi, "send" | "acknowledgeUndelivered">;
  readonly link: {
    get(): { readonly channels?: ChannelsState | undefined };
    subscribe(listener: () => void): () => void;
  };
  /** This Mac's read marks: a thread set `Done` here is read (whole-threads design 4). */
  readonly marks?: Pick<ReadMarks, "markRead">;
}

/** What the window knows of one thread's picks, whether or not one of its tags is drawn. */
interface Said {
  /** `Not saved.` is said. */
  failed: boolean;
  /** The refusals dealt with; unset until the thread's first tag has looked. */
  refused?: Set<string>;
  /** The picks seen on their way. */
  readonly seen: Set<string>;
  readonly listeners: Set<() => void>;
}

const saidOf = new WeakMap<ReadingStore, Map<string, Said>>();

/** The record of the thread `id` in `store`'s window, made at its first use. */
function said(store: ReadingStore, id: string): Said {
  const threads = saidOf.get(store) ?? new Map<string, Said>();
  saidOf.set(store, threads);
  const record = threads.get(id) ?? { failed: false, seen: new Set(), listeners: new Set() };
  threads.set(id, record);
  return record;
}

function say(record: Said, failed: boolean): void {
  record.failed = failed;
  for (const listener of record.listeners) listener();
}

/** A thread's status as a menu offers it and writes it. */
export interface ThreadStatus {
  /** The `Status` submenu of the thread `key`; none for a thread that is no session, or whose opening message is not held. */
  entry(channel: Hex, key: string): MenuItem | undefined;
  /** Writes the value a menu's choice names in the thread `key`; false when the choice is no status. */
  pick(channel: Hex, key: string, choice: string | null): boolean;
}

/** The statuses of `store`'s threads, written through `sources`. */
export function threadStatus(store: ReadingStore, sources: StateSources): ThreadStatus {
  const { host, link, marks } = sources;
  const held = (channel: Hex, key: string) =>
    store.snapshot().reading.channels.get(channel)?.threads.get(key);
  /** The status as it is when asked: a menu is up for as long as the owner likes. */
  const now = (channel: Hex, key: string) => {
    const thread = held(channel, key);
    if (!thread || thread.root === undefined || !isSession(thread)) return undefined;
    return stateView(thread, link.get().channels?.outboxes[channel]);
  };
  const write = async (channel: Hex, key: string, picked: (typeof WORK_STATES)[number]) => {
    const shown = now(channel, key);
    if (!shown || shown.locked) return;
    const record = said(store, `${channel} ${key}`);
    say(record, false);
    const message = picked !== shown.state && stateMessage(channel, key, picked);
    if (!message) return;
    const sent = await host.send({ message }).catch(() => undefined);
    if (sent?.is !== "queued") {
      say(record, true);
      return;
    }
    const done = picked === "done" ? held(channel, key) : undefined;
    if (done) marks?.markRead(channel, done);
  };
  return {
    entry(channel, key) {
      const shown = now(channel, key);
      return (
        shown && {
          is: "submenu",
          label: "Status",
          ...(shown.locked && { enabled: false }),
          items: stateItems(shown.state).filter((item) => item.is !== "submenu"),
        }
      );
    },
    pick(channel, key, choice) {
      const picked = WORK_STATES.find((value) => value === choice);
      if (picked) void write(channel, key, picked);
      return picked !== undefined;
    },
  };
}

/** The status of the thread `key`, whose opening message is held: `To verify`, `To publish` or `Done`, and whether the last pick was saved. */
export function StateTag({
  store,
  sources,
  channel,
  thread: key,
  status = true,
}: {
  store: ReadingStore;
  sources: StateSources;
  channel: Hex;
  /** The key of the thread's opening message. */
  thread: string;
  /** Whether the status word is drawn; without it the note `Not saved.` and the acknowledging of a refused pick are all it does. */
  status?: boolean;
}) {
  const { host, link } = sources;
  const held = () => store.snapshot().reading.channels.get(channel)?.threads.get(key);
  const thread = useSyncExternalStore(store.subscribe, held);
  const outbox = useSyncExternalStore(link.subscribe, () => link.get().channels?.outboxes[channel]);
  const undelivered = useSyncExternalStore(
    link.subscribe,
    () => link.get().channels?.undelivered[channel],
  );
  const record = said(store, `${channel} ${key}`);
  const failed = useSyncExternalStore(
    (listener) => {
      record.listeners.add(listener);
      return () => record.listeners.delete(listener);
    },
    () => record.failed,
  );

  // `Not saved.` is about the last pick and ends with a later one: this tag's thread, picked from any of its menus, seen as
  // a name the outbox has not held before. A state read meanwhile, or a pick told again after a reconnection, is none. This stands before
  // the refusals' effect: a refusal that comes with a later pick is still said.
  const picks = pendingPicks(outbox, key)
    .map((pick) => pick.name)
    .join(" ");
  useEffect(() => {
    const later = picks.split(" ").filter((name) => name !== "" && !record.seen.has(name));
    for (const name of later) record.seen.add(name);
    // Nothing is set while nothing is said: a state set to what it is can still draw the message's block again.
    if (record.failed && later.length > 0) say(record, false);
  }, [picks, record]);

  useEffect(() => {
    // The refusals already there when the window's first tag of the thread appears are old news: acknowledged, and nothing is said.
    const first = record.refused === undefined;
    const known = record.refused ?? new Set<string>();
    record.refused = known;
    const names = refusedStates(undelivered, key).filter((name) => !known.has(name));
    if (names.length === 0) return;
    for (const name of names) known.add(name);
    if (!first) say(record, true);
    void host.acknowledgeUndelivered({ channel, names }).catch(() => {});
  }, [undelivered, host, channel, key, record]);

  const state = thread && stateView(thread, outbox).state;
  const tagged = status && state !== undefined && state !== "active";
  if (!tagged && !failed) return null;

  return (
    <span className="pd-state-control">
      {tagged && (
        <span className="pd-state" data-state={state} title="Status">
          {STATE_WORDS[state]}
        </span>
      )}
      {failed && (
        <span className="pd-state-failed" role="status">
          Not saved.
        </span>
      )}
    </span>
  );
}
