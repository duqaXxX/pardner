/**
 * The control of a thread's state (thread state design 4): a label with the current value. A press pops the menu of the three values through
 * the host, the current one checked; another one picked is written through `channels:send` and the app's outbox, shown in place of the read
 * value until it is read back. A pick the link or the relay refuses says `Not saved.` beside the label, and the refused item is acknowledged.
 * What was said outlives the control: a row that moves to another group and a thread the filter hides draw it anew.
 * The control is off while the thread's newest state does not read here. The bot has no part in it.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { ChannelsState, HostApi } from "../../../host-interface.ts";
import type { ReadMarks } from "../../requests/board/read-marks.ts";
import { menuPoint } from "../../sidebar/keys.ts";
import { WORK_STATES } from "../reading/field-content.ts";
import type { Hex } from "../reading/ids.ts";
import type { ReadingStore } from "../reading/store.ts";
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

/** What the window's controls of one thread know between them, whether or not one of them is drawn. */
interface Said {
  /** `Not saved.` is said. */
  failed: boolean;
  /** The refusals dealt with; unset until the thread's first control has looked. */
  refused?: Set<string>;
  /** The picks seen on their way. */
  readonly seen: Set<string>;
  readonly listeners: Set<() => void>;
}

const saidOf = new WeakMap<ReadingStore, Map<string, Said>>();

/** The record of the thread `id` in `store`'s window, made at its first control. */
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

/** The state of the thread `key`, whose opening message is held, and the menu that changes it. */
export function StateControl({
  store,
  sources,
  menu,
  channel,
  thread: key,
}: {
  store: ReadingStore;
  sources: StateSources;
  /** What pops the menu of the values. */
  menu: Pick<HostApi, "popMenu">;
  channel: Hex;
  /** The key of the thread's opening message. */
  thread: string;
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

  // `Not saved.` is about the last pick and ends with a later one: this control's, or the thread's other one (summary or head), seen as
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
    // The refusals already there when the window's first control of the thread appears are old news: acknowledged, and nothing is said.
    const first = record.refused === undefined;
    const known = record.refused ?? new Set<string>();
    record.refused = known;
    const names = refusedStates(undelivered, key).filter((name) => !known.has(name));
    if (names.length === 0) return;
    for (const name of names) known.add(name);
    if (!first) say(record, true);
    void host.acknowledgeUndelivered({ channel, names }).catch(() => {});
  }, [undelivered, host, channel, key, record]);

  if (!thread) return null;
  const { state, locked } = stateView(thread, outbox);

  /** The view as it is when asked rather than when last drawn: the menu is up for as long as the owner likes. */
  const now = () => {
    const at = held();
    return at && stateView(at, link.get().channels?.outboxes[channel]);
  };
  /** `at` for a menu asked from the keyboard, which the pointer may be nowhere near; without one it opens at the pointer. */
  const pick = async (at?: { x: number; y: number }) => {
    const shown = now();
    if (!shown || shown.locked) return;
    const items = stateItems(shown.state);
    const choice = await menu.popMenu({ items, ...(at && { at }) }).catch(() => null);
    const picked = WORK_STATES.find((value) => value === choice);
    const then = now();
    if (!picked || !then || then.locked) return;
    say(record, false);
    const message = picked !== then.state && stateMessage(channel, key, picked);
    if (!message) return;
    const sent = await host.send({ message }).catch(() => undefined);
    if (sent?.is !== "queued") {
      say(record, true);
      return;
    }
    const done = picked === "done" ? held() : undefined;
    if (done) sources.marks?.markRead(channel, done);
  };

  return (
    <span className="pd-state-control">
      <button
        type="button"
        className="pd-state"
        aria-haspopup="menu"
        aria-label={`State: ${STATE_WORDS[state]}`}
        disabled={locked}
        onClick={(event) =>
          void pick(event.detail === 0 ? menuPoint(event.currentTarget) : undefined)
        }
      >
        {STATE_WORDS[state]}
        <span aria-hidden="true"> ▾</span>
      </button>
      {failed && (
        <span className="pd-state-failed" role="status">
          Not saved.
        </span>
      )}
    </span>
  );
}
