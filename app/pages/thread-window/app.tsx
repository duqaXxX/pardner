/**
 * A thread's own window (#115): the right column's thread panel, whole, with its composer, filling the window, the viewer's card over it
 * and the deletion's alerts. `Attach` in the head's menu puts the thread back in the main window, and the head's `Go to #channel` shows
 * the channel there, at the thread's message. There is no thread search, and no thread stands beside a file, which is under the card
 * already.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { cutAt } from "../../../src/core/reply/words.ts";
import { shownInProse } from "../../../src/notification/marks.ts";
import { PlaceComposer } from "../composer/view/place.tsx";
import type { Agents } from "../panels/agent/view.tsx";
import { createExchange } from "../panels/exchange/exchange.ts";
import { ANSWERS_UNMADE, namedChannel } from "../panels/exchange/panels-channel.ts";
import { ViewerCard } from "../panels/viewer/card.tsx";
import { createViewer } from "../panels/viewer/model.ts";
import type { RevealTarget } from "../shared/column/reveal.ts";
import { DeletionAlerts } from "../shared/deletion/alerts.tsx";
import { createDeletions } from "../shared/deletion/deletions.ts";
import type { History } from "../shared/reading/history.ts";
import { type Hex, refOfKey } from "../shared/reading/ids.ts";
import { channelName, shownBot, shownTitle } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import type { Thread as Held } from "../shared/reading/thread.ts";
import { useReadingValue } from "../shared/reading/use-reading.ts";
import { NotDeleted, useNotDeleted } from "../shared/rows/not-deleted.ts";
import { usePresence } from "../shared/use-presence.ts";
import { onReaderInput } from "../shell/opening.ts";
import { realClock } from "../shell/search/clock.ts";
import { markRow } from "../shell/search/opening.ts";
import { openThread } from "../shell/state.ts";
import { type Away, ThreadPanel } from "../thread/panel.tsx";
import { ReadsDrawn, useThreadWiring } from "../thread/wiring.tsx";
import { Grip } from "./grip.tsx";
import { markOf, statusOf, workingOf } from "./mark.ts";
import type { Subject, ThreadShell, WantedRow } from "./state.ts";
import { useTabDrop } from "./tab-drop.ts";
import "./thread-window.css";

/** The most characters of a session's title the window's own title holds, the `…` of a cut one among them. */
const MOST_TITLE = 80;

/** The channel's and the bot's names, which the window's title ends with and the head's caption is. */
function captionOf(held: Held, channel: Hex, read: ReadingState): string {
  const bot = held.bot === undefined ? "" : shownInProse(shownBot(held.bot, read));
  return [shownInProse(channelName(channel, read)), bot].filter(Boolean).join(" · ");
}

/** Resolves once the start set is read, before which no page is asked; never when `given` up. */
function loaded(reading: ReadingStore, given: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const look = () => {
      if (!reading.snapshot().history.loaded) return;
      off();
      resolve();
    };
    const off = reading.subscribe(look);
    given.addEventListener("abort", off);
    look();
  });
}

/**
 * The list's target for the row the window was asked for: handed over once the thread is loaded whole, since the list lets go a row it
 * does not draw, and marked when it lands, if it holds the hit. The reader's wheel, key or press before then gives it up.
 */
function useWantedRow(
  { reading }: ThreadShell,
  { channel, thread }: Subject,
  wanted: WantedRow | undefined,
) {
  const [target, setTarget] = useState<RevealTarget>();
  const unmark = useRef<() => void>(undefined);
  useEffect(() => () => unmark.current?.(), []);
  useEffect(() => {
    if (!wanted) return;
    const given = new AbortController();
    const unlisten = onReaderInput(() => given.abort());
    const { n, row, unfold, exact, words } = wanted;
    // Before the next one is handed over, so that two rows are never marked.
    unmark.current?.();
    void (async () => {
      await loaded(reading, given.signal);
      const root = refOfKey(thread);
      if (given.signal.aborted || !root) return;
      // A page that cannot be read still leaves the rows held, which may have the row.
      await (reading.pages as History).loadThread(channel, root);
      if (given.signal.aborted) return;
      unlisten();
      setTarget({
        n,
        request: {
          channel,
          root: unfold ?? row,
          ...(unfold !== undefined && { unfold }),
          ...(words !== undefined && { words }),
          ...(exact && {
            landed: (found) => {
              unmark.current?.();
              unmark.current = markRow(found, realClock);
            },
          }),
        },
      });
    })();
    return () => {
      given.abort();
      unlisten();
    };
  }, [reading, channel, thread, wanted]);
  const take = useCallback(
    (n: number) => setTarget((held) => (held?.n === n ? undefined : held)),
    [],
  );
  return { target, take };
}

function Thread({ shell, subject }: { shell: ThreadShell; subject: Subject }) {
  const { host, reading } = shell;
  const { channel, thread } = subject;
  const { wanted, seen, tabbed, id } = useSyncExternalStore(shell.view.subscribe, shell.view.get);
  const drop = useTabDrop(host, { tabbed, id });
  const [deletions] = useState(() =>
    createDeletions({ host, loadThread: (reading.pages as History).loadThread }),
  );
  // The window makes no channel: its viewer and its agents ask through the one the person has, or say where to open an agent first.
  const [gate] = useState(() =>
    namedChannel(host, reading, "Open an agent from the main window once."),
  );
  // The window's own exchange and viewer: it has no repository view.
  const [panels] = useState(() => {
    const exchange = createExchange({
      host,
      reading,
      link: shell.link,
      gate,
    });
    return { exchange, viewer: createViewer(exchange) };
  });
  const { viewer } = panels;
  const [agents] = useState((): Agents => ({ host, link: shell.link, marks: shell.marks, gate }));
  // The exchange of a word's answer, which says its own sentence where there is no channel yet.
  const [words] = useState(() =>
    createExchange({
      host,
      reading,
      link: shell.link,
      gate: namedChannel(host, reading, ANSWERS_UNMADE),
    }),
  );
  // Whether the thread gives its place to an agent or to its Git view: its replies are then not on screen.
  const [away, setAway] = useState<Away>();
  const { stores, composers, panelOf } = useThreadWiring({
    host,
    reading,
    link: shell.link,
    viewer,
    deletions,
    marks: shell.marks,
    answers: () => words,
  });
  useEffect(() => {
    // A window that ends runs no React cleanup: what the viewer and a word's card asked is let go as the page goes. The card alone
    // is closed: a composer dropped here would no longer set its last typed text.
    const stop = () => {
      composers.of({ channel, thread }).closeAnswer();
      viewer.stop();
      panels.exchange.stop();
      words.stop();
    };
    addEventListener("pagehide", stop);
    return () => removeEventListener("pagehide", stop);
  }, [composers, channel, thread, panels, viewer, words]);
  const viewed = useSyncExternalStore(viewer.subscribe, viewer.get);
  const { target, take } = useWantedRow(shell, subject, wanted);
  const open = useReadingValue(reading, (read) =>
    openThread(read, { channel, root: thread }, channel),
  );
  const caption = useReadingValue(reading, (read) => {
    const held = read.channels.get(channel)?.threads.get(thread);
    return held && captionOf(held, channel, read);
  });
  const channelShown = useReadingValue(reading, (read) => channelName(channel, read));
  const title = useReadingValue(reading, (read) => {
    const held = read.channels.get(channel)?.threads.get(thread);
    if (!held) return undefined;
    return [cutAt(shownTitle(held), MOST_TITLE), captionOf(held, channel, read)]
      .filter(Boolean)
      .join(" · ");
  });
  // The read marks are drawn from `shell.marks`, which says through its own subscription that one rose.
  useSyncExternalStore(shell.marks.subscribe, shell.marks.get);
  // A status picked here stands before it is read back, and an offline bot stills the arc: both are the link's.
  const outbox = useSyncExternalStore(
    shell.link.subscribe,
    () => shell.link.get().channels?.outboxes[channel],
  );
  const presence = usePresence(shell.link);
  const undelivered = useSyncExternalStore(
    shell.link.subscribe,
    () => shell.link.get().channels?.undelivered,
  );
  const refusedDeletions = useNotDeleted(undelivered);
  const heldIn = (read: ReadingState) => read.channels.get(channel)?.threads.get(thread);
  const mark = useReadingValue(reading, (read) => {
    const held = heldIn(read);
    return held && markOf(read, channel, held, !seen || away !== undefined, shell.marks, outbox);
  });
  const work = useReadingValue(reading, (read) => {
    const held = heldIn(read);
    return held && workingOf(read, channel, held, outbox, presence);
  });
  const status = useReadingValue(reading, (read) => {
    const held = heldIn(read);
    return held && statusOf(read, channel, held, outbox);
  });
  // The host window and its strip show what is reported: a view's `document.title` does not reach them.
  useLayoutEffect(() => {
    if (title === undefined) return;
    const signs = { ...(mark && { mark }), ...(work && { work }), ...(status && { status }) };
    void host.reportTab({ title, ...signs }).catch(() => {});
  }, [host, title, mark, work, status]);
  const place = { channel, thread };
  return (
    // A drop is the page's, not a control's. The viewer's card makes the window inert, which is not hit-testable, and a drop then lands on
    // its siblings: the handlers sit on an element that holds them all and has no box of its own.
    <NotDeleted.Provider value={refusedDeletions}>
      <div className="pd-thread-shell" {...drop.handlers}>
        <div
          className="pd-thread-window"
          inert={viewed !== undefined}
          data-tabbed={tabbed ? "" : undefined}
          data-drop={drop.over ? "" : undefined}
        >
          {/* Without the panel there is no head row to move the window by, and the title bar is hidden (with tabs the strip is the bar). */}
          {open === undefined && <div className="pd-thread-drag" />}
          {open !== undefined && (
            <ThreadPanel
              {...panelOf({ channel, thread: open })}
              agents={agents}
              onAway={setAway}
              target={target}
              onTaken={take}
              composer={<PlaceComposer composers={composers} stores={stores} place={place} />}
              onAttach={() => void host.attachThread().catch(() => {})}
              goTo={{
                name: channelShown,
                onGo: () =>
                  void host.showMain({ channel, thread, inChannel: true }).catch(() => {}),
              }}
              {...(caption && { caption })}
              attention={mark}
              work={work}
              {...(id !== undefined && { grip: <Grip id={id} /> })}
            />
          )}
        </div>
        {open !== undefined && seen && !away && (
          <ReadsDrawn store={reading} marks={shell.marks} channel={channel} thread={open} />
        )}
        {viewed && (
          <ViewerCard viewer={viewer} shot={viewed} reading={reading} host={host} toggles={false} />
        )}
        <DeletionAlerts deletions={deletions} />
      </div>
    </NotDeleted.Provider>
  );
}

/** The window's whole tree: nothing until it knows which thread it was opened with. */
export function ThreadWindow({ shell }: { shell: ThreadShell }) {
  const { subject } = useSyncExternalStore(shell.view.subscribe, shell.view.get);
  return subject && <Thread shell={shell} subject={subject} />;
}
