/**
 * The notifier (menu bar item design 4, P10 design 4.3): it hears the page's stores, with no React
 * effect, and asks the main process to show and to remove notifications. What is told is `plan.ts`'s; this holds what a plan cannot: the gate
 * that tells the start set from a live message, the requests whose notification may be on screen and the requests answered whose bot has not
 * settled them. The permission, a removal that must wait for its show and a press on a notification are the main process's (P10 design 4.4
 * and 4.5).
 */

import { readNoteId, requestNoteId } from "../../../../src/notification/note-id.ts";
import type { Events, HostApi } from "../../../host-interface.ts";
import { judgeShown } from "../../shared/delivered.ts";
import type { NotifyPrefs } from "../../shared/notify.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { threadAt } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { callEach } from "../../shared/store.ts";
import { NOTHING_SEEN } from "./checks.ts";
import { noteOfChecks, noteOfDone, noteOfRequest } from "./notes.ts";
import { type Change, changes, newest, type Place } from "./plan.ts";

export interface NotifierSources {
  readonly host: Pick<
    HostApi,
    "showNotification" | "removeNotifications" | "deliveredNotifications"
  >;
  readonly reading: Pick<ReadingStore, "subscribe" | "snapshot">;
  /** The panel's store of the link: what it says of the pairing; told also of a change of the outboxes. */
  readonly link: {
    get(): { readonly gate?: Events["link:gate"] | undefined };
    subscribe(listener: () => void): () => void;
  };
  /** Read at each raise. */
  prefs(): NotifyPrefs;
}

export interface Notifier {
  /** The requests whose notification may be on screen, by key. */
  readonly raised: ReadonlySet<string>;
  /** The requests the reading shows replied, whose bot has not settled them. */
  readonly settling: ReadonlySet<string>;
}

/** Starts the page's one notifier, which hears its sources for the page's whole life. */
export function startNotifier({ host, reading, link, prefs }: NotifierSources): Notifier {
  const raised = new Set<string>();
  const settling = new Set<string>();
  // The thread of each request in `raised` or `settling`.
  const places = new Map<string, Place>();
  // The gate: shut until the relay has answered the start set, and again after a reset. What the device's copy shows before says nothing
  // of what was written since it was saved. It waits for no thread of the states, which the relay may refuse.
  let gate = false;
  let generation = 0;
  // What is news (whole-threads design 4): above its thread's position in `seen`, else above its channel's in `heads`, the newest
  // header when this notifier opened, or where the pass of a new incarnation ended. `passed` is the last such end that was taken.
  let seen: ReadonlyMap<string, number> = new Map();
  let heads: ReadonlyMap<Hex, number> = new Map();
  let passed: ReadonlyMap<Hex, number> = new Map();
  // Whether what macOS shows was judged with every open thread on screen.
  let adopted = false;
  // What was seen of each request's checks, in memory only. A reset keeps it until the open threads are on screen again: what was
  // seen of one that did not come back is then forgotten.
  let checks = NOTHING_SEEN;
  let old: ReadingState | undefined;
  let wasPaired = false;

  const current = () => reading.snapshot().reading;
  const paired = () => link.get().gate === "paired";
  const on = (kind: Exclude<keyof NotifyPrefs, "notifications">) => {
    const set = prefs();
    return set.notifications && set[kind];
  };
  const remove = (ids: string[]) => {
    if (ids.length > 0) void host.removeNotifications({ ids }).catch(() => {});
  };
  const delivered = (take: (ids: string[]) => void) =>
    void host.deliveredNotifications().then(take, () => {});
  const status = (key: string) => {
    const place = places.get(key);
    return place && threadAt(current(), place)?.requests.get(key)?.is;
  };
  /** The place of a ref that nothing holds any more is forgotten. */
  const drop = (key: string) => {
    raised.delete(key);
    if (!settling.has(key)) places.delete(key);
  };

  /** A request whose thread is not on screen while the states are still to come: it may be on its way, so nothing is known of it. */
  const onItsWay = (key: string) => {
    const place = places.get(key);
    return !reading.snapshot().history.current && !!place && !threadAt(current(), place);
  };

  /** A ref leaves `settling` when the bot settled it or its request is gone from the reading. */
  function settle(): void {
    for (const key of [...settling]) {
      if (onItsWay(key)) continue;
      const is = status(key);
      if (is !== "replied" && is !== "open") {
        settling.delete(key);
        if (!raised.has(key)) places.delete(key);
      }
    }
  }

  /**
   * What macOS still shows: a request that is open goes into `raised`, so that a `gone` covers it later, and a stale one is removed
   * (`judgeShown`). A reset while this waits leaves the next start set to adopt.
   */
  function adopt(): void {
    const mine = generation;
    judgeShown(host, {
      still: () => gate && current().generation === mine,
      isOpen: ({ place, request }) =>
        threadAt(current(), place)?.requests.get(request)?.is === "open",
      open: (notes) => {
        for (const { place, request } of notes) {
          raised.add(request);
          places.set(request, place);
        }
      },
    });
  }

  /**
   * The pairing ended: the request notifications go, raised and delivered, and the notifier forgets them. macOS keeps a delivered
   * notification's text, the command included, until it is removed.
   */
  function forget(): void {
    remove(
      [...raised].flatMap((key) => {
        const place = places.get(key);
        return place ? [requestNoteId(place, key)] : [];
      }),
    );
    raised.clear();
    settling.clear();
    places.clear();
    delivered((ids) => {
      // Paired again meanwhile: what is shown then is judged by the next adoption.
      if (!paired()) remove(ids.filter((id) => readNoteId(id)?.request !== undefined));
    });
  }

  function apply(change: Change): void {
    if (change.is === "gone") {
      const key = change.request;
      const place = places.get(key);
      if (place) remove([requestNoteId(place, key)]);
      if (status(key) === "replied") settling.add(key);
      drop(key);
      return;
    }
    const { place } = change;
    const thread = threadAt(current(), place);
    if (!thread) return;
    if (change.is === "done") {
      if (on("notifyDone") && paired())
        void host
          .showNotification(noteOfDone(current(), place, thread, change.mark))
          .catch(() => {});
      return;
    }
    if (change.is === "checks") {
      if (on("notifyChecks") && paired())
        void host.showNotification(noteOfChecks(current(), place, thread, change)).catch(() => {});
      return;
    }
    const { key } = change.request;
    settling.delete(key);
    // Nothing is raised, so nothing is left to raise when the setting comes back: its position is recorded.
    if (!on("notifyWaiting") || !paired()) {
      places.delete(key);
      return;
    }
    raised.add(key);
    places.set(key, place);
    // A `gone` that follows asks its removal after this, and the main process makes it wait for the show.
    void host
      .showNotification(noteOfRequest(current(), place, thread, change.request))
      .catch(() => drop(key));
  }

  /** One pass over the reading: leaves an ended pairing's requests behind, shuts or opens the gate, then raises and removes. */
  function pass(): void {
    const { reading: now, history } = reading.snapshot();
    const before = old ?? now;
    old = now;
    const pairing = link.get().gate;
    // A `starting` says nothing yet: it is also the link's process coming back, which ends no pairing.
    if (pairing !== "starting") {
      if (wasPaired && pairing === "not-ready") forget();
      wasPaired = pairing === "paired";
    }
    if (now.generation !== generation) {
      generation = now.generation;
      seen = new Map();
      gate = false;
    }
    if (!gate && !history.settled) return;
    // At the opening what the start set holds is at or below `heads`, and what came live since is above.
    const opening = !gate;
    if (opening) {
      gate = true;
      adopted = false;
      seen = new Map();
      ({ heads, passed } = history);
    } else if (history.current && history.passed !== passed) {
      // A new incarnation's open threads are all judged by now: what is left unjudged was closed when its pass ended.
      passed = history.passed;
      heads = new Map([...heads, ...passed]);
    }
    settle();
    // Once every open thread is on screen: before that, a thread not there says nothing of its request.
    if (history.current && !adopted) {
      adopted = true;
      adopt();
    }
    const known = new Set([...raised].filter((key) => !onItsWay(key)));
    const found = changes(opening ? now : before, now, {
      seen,
      heads,
      raised: known,
      // A request of `settling` that waits again: it is read open, without the reply.
      again: settling,
      checks,
      current: history.current,
    });
    checks = found.checks;
    seen = newest(now, seen);
    // One change that fails, or a thread that could not be judged, leaves the others applied; the first error is thrown after them.
    const { failed } = found;
    callEach([
      ...found.changes.map((change) => () => apply(change)),
      ...(failed
        ? [
            () => {
              throw failed.error;
            },
          ]
        : []),
    ]);
  }

  reading.subscribe(pass);
  link.subscribe(pass);
  pass();

  return { raised, settling };
}
