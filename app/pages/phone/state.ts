/**
 * What the phone's page holds of the host, started by the entry module before anything is drawn: the
 * stores the screens read, the composers, the answers on the request cards, and the stack of screens,
 * which says what history is read. One page draws every screen, so these are the desktop's stores with
 * no window around them.
 */
import type { WorkState } from "../../../src/protocol/fields.ts";
import type { HostOf, Prefs } from "../../host-interface.ts";
import { inFrame } from "../composer/view/animation-frame.ts";
import { AnswerCard } from "../composer/view/answer-card.tsx";
import { composerSources, createComposers } from "../composer/view/composers.ts";
import { webField } from "../composer/view/web-field.ts";
import { shownStates, toggled } from "../conversation/state-filter.ts";
import { startAgentSweep } from "../panels/agent/sweep.ts";
import type { Agents } from "../panels/agent/view.tsx";
import { createExchange } from "../panels/exchange/exchange.ts";
import { ANSWERS_UNMADE, namedChannel } from "../panels/exchange/panels-channel.ts";
import { startPersons } from "../persons/model.ts";
import { tellPerson } from "../persons/tell.ts";
import { boardInputs } from "../requests/board/board.ts";
import { startFolds } from "../requests/board/folds.ts";
import { startReadMarks } from "../requests/board/read-marks.ts";
import { createAnswers } from "../requests/cards/store.ts";
import { worldOver } from "../requests/setup/world.ts";
import { createFileStore } from "../shared/files/files.tsx";
import { closeWindow } from "../shared/host.ts";
import { keptChannels } from "../shared/kept-channels.ts";
import { hearPrefs, prefsWriter } from "../shared/prefs.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { sidebarSource } from "../shared/reading/sidebar-source.ts";
import { startReading } from "../shared/reading/store.ts";
import { held, heldValue, unheard } from "../shared/store.ts";
import { followPrefs } from "../shared/theme.ts";
import { createOpenSent } from "../shell/open-sent.ts";
import { followAppLink, type LinkState } from "../shell/state.ts";
import { FIRST_LIGHT } from "../sidebar/model/light.ts";
import {
  composing,
  cut,
  NAV,
  type Nav,
  phased,
  popped,
  pushed,
  sent,
  type View,
  viewKey,
  wanted,
} from "./nav.ts";
import { phoneHost } from "./phone-host.ts";
import { pickFiles } from "./pick.ts";
import { followStale } from "./stale.ts";

/** The phone's stores, its composers and its screens, over `pageHost`, the host of the page. */
export function startPhone(pageHost: HostOf<"phone">) {
  const nav = held<Nav>(NAV);
  const hasForm = ({ stack }: Nav) => stack.some((view) => view.is === "form");
  /** Takes the stack to what `next` makes of it: a form that leaves it tells the main half. */
  const go = (next: (now: Nav) => Nav) => {
    const was = nav.get();
    const now = next(was);
    if (now === was) return;
    nav.put(now);
    if (hasForm(was) && !hasForm(now)) closeWindow(pageHost);
  };
  const host = phoneHost(pageHost, () => {
    void pageHost.windowContent().then(
      (content) => {
        // None once it was taken: a later open was asked first, and was given the form now followed.
        const form = content?.kind === "form" ? content.form : undefined;
        if (form?.is !== "setup" && form?.is !== "start") return;
        // A form that opens as the pairing ends has no screen to stand on.
        if (nav.get().paired) go((now) => pushed(now, { is: "form", form }));
        else closeWindow(pageHost);
      },
      () => {},
    );
  });

  const reading = startReading(host, {
    messages: true,
    pages: { page: host.page, floor: host.floor, drop: host.drop },
  });
  const link = held<LinkState>({ phase: { is: "starting" }, light: FIRST_LIGHT, reachable: false });
  followAppLink(host, link.put);
  const persons = startPersons(host);
  tellPerson(host, reading, link, () => link.get().phase.is === "paired");
  /** Who could not be removed, as the main half told the page that took the place of the one that asked. */
  const unremoved = heldValue<string | undefined>(undefined);
  host.onNotRemoved(unremoved.put);
  const marks = startReadMarks(host);
  const folds = startFolds(host);
  const answers = createAnswers({ host, reading, link, device: "iPhone" });
  // The thread a mention in a channel starts comes up over the channel.
  const openSent = createOpenSent({
    reading,
    thread: {
      // Every way off a channel is a change of the screen, which ends the wait.
      subscribe: unheard,
      choose({ channel, root }) {
        go((now) => {
          const view = composing(now);
          return view?.channel === channel ? sent(now, view, root) : now;
        });
        return false;
      },
    },
  });
  // What a word's answer is asked through, one for each pairing, in the Panels channel a Mac made.
  const newWords = () =>
    createExchange({ host, reading, link, gate: namedChannel(host, reading, ANSWERS_UNMADE) });
  let words = newWords();
  const composers = createComposers({
    host,
    answers: { exchange: () => words, Card: AnswerCard },
    frame: inFrame,
    field: { ...webField, choose: pickFiles },
    // Return makes a new line and the button sends.
    sends: false,
    device: "iPhone",
    // A bare `/bind` leads to the channel's settings, as on the desktop.
    openSettings: (channel) =>
      go((now) => pushed(now, { is: "settings", channel: channel as Hex })),
    ...composerSources(reading, link),
    sending: openSent.sending,
  });
  const files = createFileStore(host);
  host.onPhase((phase) => {
    const was = nav.get().paired;
    go((now) => phased(now, phase.is));
    // The pairing ended: its drafts' controllers, its fetched images and its answers go with it.
    if (was && !nav.get().paired) {
      composers.drop();
      words.stop();
      words = newWords();
      files.drop();
      answers.drop();
    }
    // Also at a start with no pairing: what an ended one left is dropped.
    folds.keep(keptChannels(phase.is, reading.snapshot().reading.erased));
  });
  followPrefs(host);

  // A channel deleted takes its screens and its fold with it; a thread deleted is its own screen's to see.
  let gone: ReadonlySet<Hex> | undefined;
  reading.subscribe(() => {
    const { erased } = reading.snapshot().reading;
    if (erased !== gone) {
      gone = erased;
      folds.keep(keptChannels(link.get().phase.is, erased));
    }
    go((now) => cut(now, (view) => "channel" in view && erased.has(view.channel)));
  });

  // Each channel's ticked thread statuses, a setting of the person's which the main half holds for one launch and writes to no file
  // (persons design, P6): the page a switch of person makes reads them again.
  const filters = held<NonNullable<Prefs["stateFilters"]>>({});
  const settings = prefsWriter(host);
  hearPrefs(host, (prefs) => {
    // While one of its own writes is on its way, what it hears is older.
    if (!settings.writing()) filters.put(prefs.stateFilters ?? {});
  });

  // What an agent's view is drawn with (#617), one for the page's life: it asks in the Panels channel a Mac made.
  const agents: Agents = {
    host,
    link,
    marks,
    gate: namedChannel(host, reading, "Open an agent on your Mac once."),
    keptOnPageHide: true,
  };

  // The history of what is on screen, asked when that changes. What the channel's filter hides is not read either.
  const { pages } = reading;
  // The page's life is the sweep's: nothing stops it.
  if (pages) startAgentSweep({ host, reading, link, pages });
  const asked = () => {
    const next = wanted(nav.get());
    // A thread opened from the sessions screen keeps reading `Done`: the board under it keeps the pages it asked.
    const done =
      next.channel !== undefined &&
      (nav.get().stack.some((view) => view.is === "sessions") ||
        shownStates(filters.get(), next.channel).includes("done"));
    return { ...next, done };
  };
  let read = JSON.stringify(asked());
  const ask = () => {
    const next = asked();
    const key = JSON.stringify(next);
    if (!pages || key === read) return;
    read = key;
    if (next.board) {
      // A board has no thread open: the one left is dropped.
      pages.open(undefined);
      pages.setBoard(() => boardInputs(reading.snapshot()));
      pages.showBoard();
      return;
    }
    pages.setBoard(undefined);
    pages.show(next.channel, next.done);
    pages.open(next.thread);
  };
  nav.subscribe(() => {
    openSent.screen(composing(nav.get())?.channel);
    ask();
  });
  /** The thread screens that show an agent in their thread's place, each with what returns to the thread. */
  const covered = new Map<string, () => void>();
  // The thread on screen, said at each move: iOS shows no notification of it (iPhone push design 10). The first word of a
  // page is also where the thread of a tapped notification is given to it (design 9).
  const sayShowing = () => {
    const { paired, stack } = nav.get();
    if (!paired) return;
    const top = stack.at(-1);
    const thread =
      top?.is === "thread" && !covered.has(viewKey(top))
        ? { channel: top.channel, thread: top.root }
        : undefined;
    void host.showingThread({ ...(thread && { thread }) }).catch(() => {});
  };
  nav.subscribe(sayShowing);
  // The thread of a tapped notification comes up over whatever stands.
  host.onNotificationOpen(({ channel, thread }) => {
    if (!nav.get().paired) return;
    // Under a modal dialog the new screen would answer no touch: each is closed, as by its own Escape.
    for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[open]"))
      dialog.close();
    const view: View = { is: "thread", channel: channel as Hex, root: thread };
    // Its screen may stand already, with an agent in the thread's place.
    covered.get(viewKey(view))?.();
    go((now) => pushed(now, view));
  });
  // The notifications of requests that no longer wait, judged at each change and at each return to the app (design 10).
  const returned = followStale(host, reading);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") returned();
  });
  filters.subscribe(ask);
  void host.sync().catch(() => {});

  // The forms read the page's own reading: one of their own would stay for the page's life.
  const world = worldOver(reading, link);

  return {
    host,
    persons,
    unremoved,
    // What a thread's status is written through, and where a pick on its way is read.
    states: { host, link, marks },
    answers,
    agents,
    openWorld: () => world,
    nav,
    link,
    reading,
    source: sidebarSource(reading),
    marks,
    folds,
    composers,
    files,
    open: (view: View) => go((now) => pushed(now, view)),
    /**
     * `view`, a thread's screen, shows an agent in the thread's place, which `leave` takes away. What this gives back says
     * it shows the thread again, or is gone.
     */
    cover(view: View, leave: () => void): () => void {
      const key = viewKey(view);
      covered.set(key, leave);
      sayShowing();
      return () => {
        covered.delete(key);
        sayShowing();
      };
    },
    back: () => go(popped),
    filters,
    /** The owner does something else on the channel's screen: the thread of a send no longer comes up over it. */
    stay: () => openSent.cancel(),
    /** Ticks `state` the other way in `channel`'s filter. */
    toggleState(channel: Hex, state: WorkState) {
      const states = [...toggled(shownStates(filters.get(), channel), state)];
      filters.put({ [channel]: states });
      settings.write({ stateFilters: { [channel]: states } });
    },
    /** Takes away the first screen `gone` names, with what stands over it. */
    drop: (gone: (view: View) => boolean) => go((now) => cut(now, gone)),
  };
}

export type Phone = ReturnType<typeof startPhone>;
