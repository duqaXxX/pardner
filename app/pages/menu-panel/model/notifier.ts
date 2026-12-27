/**
 * The notifier (menu bar item design 4, P10 design 4.3): it hears the page's stores, with no React
 * effect, and asks the main process to show and to remove notifications. What is told is `plan.ts`'s; this holds what a plan cannot: the gate
 * that tells the start set from a live message, the requests whose notification may be on screen, the requests answered whose bot has not
 * settled them, and a press on a button. The permission, a removal that must wait for its show and a press on a notification's body are the
 * main process's (P10 design 4.4 and 4.5).
 */
import type { Events, HostApi, Prefs } from "../../../host-interface.ts";
import { answerFailed, cardState } from "../../requests/cards/state.ts";
import type { Answers } from "../../requests/cards/store.ts";
import { ownerRequest } from "../../shared/reading/derived.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { callEach } from "../../shared/store.ts";
import { NOTHING_SEEN } from "./checks.ts";
import {
  buttonsOf,
  checksNote,
  doneNote,
  readNoteId,
  requestNote,
  requestNoteId,
} from "./notes.ts";
import { type Change, changes, type Held, newest, type Place, threadAt } from "./plan.ts";

export type NotifyPrefs = Pick<
  Prefs,
  "notifications" | "notifyWaiting" | "notifyDone" | "notifyChecks"
>;

export interface NotifierSources {
  readonly host: Pick<
    HostApi,
    "showNotification" | "removeNotifications" | "deliveredNotifications" | "showMain"
  >;
  readonly reading: Pick<ReadingStore, "subscribe" | "snapshot">;
  readonly answers: Pick<Answers, "subscribe" | "world" | "press">;
  /** The panel's store of the link: what it says of the pairing; told also of a change of the outboxes. */
  readonly link: {
    get(): { readonly gate?: Events["link:gate"] | undefined };
    subscribe(listener: () => void): () => void;
  };
  /** Read at each raise. */
  prefs(): NotifyPrefs;
}

export interface Notifier {
  /** A button of a notification: the card's own answer, for a request whose notification has buttons; else the thread is opened. */
  press(id: string, button: Events["notify:press"]["button"]): void;
  /** The requests whose notification may be on screen, by key. */
  readonly raised: ReadonlySet<string>;
  /** The requests answered whose bot has not settled them: `replied` by the reading, `pressed` on a notification. */
  readonly settling: ReadonlyMap<string, "replied" | "pressed">;
}

const requestAt = (reading: ReadingState, place: Place, key: string): Message | undefined =>
  threadAt(reading, place)?.items.find(
    (item): item is Message => item.item === "message" && item.key === key,
  );

/** Starts the page's one notifier, which hears its sources for the page's whole life. */
export function startNotifier({ host, reading, answers, link, prefs }: NotifierSources): Notifier {
  const raised = new Set<string>();
  const settling = new Map<string, "replied" | "pressed">();
  // The thread of each request in `raised` or `settling`.
  const places = new Map<string, Place>();
  // The gate: shut until the start set is answered, and again after a reset.
  let gate = false;
  let generation = 0;
  // What is news (whole-threads design 4): above its thread's position in `seen`, else above its channel's in `heads`, the newest
  // header when this notifier opened, or where the pass of a new incarnation ended. `passed` is the last such end that was taken.
  let seen: ReadonlyMap<string, number> = new Map();
  let heads: ReadonlyMap<Hex, number> = new Map();
  let passed: ReadonlyMap<Hex, number> = new Map();
  // Whether what macOS shows was judged with every open thread on screen.
  let adopted = false;
  // The `Work done`s that wait for the report of a background task: of this connection and this pairing, in memory only.
  let held: Held = new Map();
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
  const failed = (key: string) => {
    const place = places.get(key);
    const request = place && requestAt(current(), place, key);
    return request !== undefined && answerFailed(answers.world(request));
  };
  /** The place of a ref that nothing holds any more is forgotten. */
  const drop = (key: string) => {
    raised.delete(key);
    if (!settling.has(key)) places.delete(key);
  };

  /** A request whose thread is not on screen while the states are still to come: it may be on its way, so nothing is known of it. */
  const onItsWay = (key: string) => {
    const place = places.get(key);
    return !reading.snapshot().history.stated && !!place && !threadAt(current(), place);
  };

  /** A ref leaves `settling` when the bot settled it or its request is gone from the reading; one the reading shows replied becomes `replied`. */
  function settle(): void {
    for (const key of [...settling.keys()]) {
      if (onItsWay(key)) continue;
      const is = status(key);
      if (is === "replied") settling.set(key, "replied");
      else if (is !== "open") {
        settling.delete(key);
        if (!raised.has(key)) places.delete(key);
      }
    }
  }

  /** The refs of `settling` that wait again: a reply the bot refused, or an answer from a notification that was not sent or delivered. */
  const again = () =>
    new Set([...settling].flatMap(([key, how]) => (how === "replied" || failed(key) ? [key] : [])));

  /**
   * What macOS still shows: a request that is open goes into `raised`, so that a `gone` covers it later, and any other request's is removed.
   * A `Work done` stays: it states a past fact. A reset while this waits leaves the next start set to adopt.
   */
  function adopt(): void {
    const mine = generation;
    delivered((ids) => {
      if (!gate || current().generation !== mine) return;
      for (const id of ids) {
        const { place, request } = readNoteId(id) ?? {};
        if (!place || request === undefined) continue;
        if (threadAt(current(), place)?.requests.get(request)?.is === "open") {
          raised.add(request);
          places.set(request, place);
        } else remove([id]);
      }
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
    held = new Map();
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
      if (status(key) === "replied") settling.set(key, "replied");
      drop(key);
      return;
    }
    const { place } = change;
    const thread = threadAt(current(), place);
    if (!thread) return;
    if (change.is === "done") {
      if (on("notifyDone") && paired())
        void host
          .showNotification(doneNote(current(), place, thread, change.prompt))
          .catch(() => {});
      return;
    }
    if (change.is === "checks") {
      if (on("notifyChecks") && paired())
        void host.showNotification(checksNote(current(), place, thread, change)).catch(() => {});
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
      .showNotification(requestNote(current(), place, thread, change.request))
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
      held = new Map();
      gate = false;
    }
    if (!gate && !history.loaded) return;
    // At the opening nothing is live: what the start set holds is at or below `seen`.
    const opening = !gate;
    if (opening) {
      gate = true;
      adopted = false;
      seen = newest(now);
      ({ heads, passed } = history);
    } else if (history.stated && history.passed !== passed) {
      // A new incarnation's open threads are all judged by now: what is left unjudged was closed when its pass ended.
      passed = history.passed;
      heads = new Map([...heads, ...passed]);
    }
    settle();
    // Once every open thread is on screen: before that, a thread not there says nothing of its request.
    if (history.stated && !adopted) {
      adopted = true;
      adopt();
    }
    const known = new Set([...raised].filter((key) => !onItsWay(key)));
    const found = changes(opening ? now : before, now, {
      seen,
      heads,
      raised: known,
      again: again(),
      held,
      checks,
      stated: history.stated,
    });
    held = found.held;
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

  function answer(place: Place, key: string, button: Events["notify:press"]["button"]): boolean {
    const request = requestAt(current(), place, key);
    // A notification with no buttons answers nothing, though its card has them (a question's Skip, a terminal's Go).
    if (!request || !buttonsOf(ownerRequest(request))) return false;
    const state = cardState(answers.world(request));
    const controls = state.is === "open" ? state.controls : undefined;
    const chosen = (button === "first" ? controls?.primary : controls?.secondary)?.answer;
    if (!chosen) return false;
    // macOS dismissed the notification: the ref waits for the bot. Before the press, which tells the store's listeners.
    raised.delete(key);
    settling.set(key, "pressed");
    places.set(key, place);
    answers.press(request, chosen);
    pass();
    return true;
  }

  reading.subscribe(pass);
  answers.subscribe(pass);
  link.subscribe(pass);
  pass();

  return {
    raised,
    settling,
    press(id, button) {
      const named = readNoteId(id);
      if (!named) return;
      const { place, request } = named;
      if (request !== undefined && paired() && answer(place, request, button)) return;
      void host.showMain({ channel: place.channel, thread: place.thread }).catch(() => {});
    },
  };
}
