/**
 * A thread's own window (#115): the right column's thread panel, whole, with its composer, filling the window, the viewer's card over it
 * and the deletion's alerts. `Attach` in the head's menu puts the thread back in the main window. There is no thread search, and no thread
 * stands beside a file, which is under the card already.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { PlaceComposer, PlacePending } from "../composer/view/place.tsx";
import type { Agents } from "../panels/agent/view.tsx";
import { mainExchange } from "../panels/exchange/exchange.ts";
import { namedChannel } from "../panels/exchange/panels-channel.ts";
import { ViewerCard } from "../panels/viewer/card.tsx";
import { createViewer } from "../panels/viewer/model.ts";
import type { RevealTarget } from "../shared/column/reveal.ts";
import { DeletionAlerts } from "../shared/deletion/alerts.tsx";
import { createDeletions } from "../shared/deletion/deletions.ts";
import { shownInProse } from "../shared/markdown/marks.ts";
import type { History } from "../shared/reading/history.ts";
import { type Hex, refOfKey } from "../shared/reading/ids.ts";
import { botName, channelName, shownTitle } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import type { Thread as Held } from "../shared/reading/thread.ts";
import { onReaderInput } from "../shell/opening.ts";
import { realClock } from "../shell/search/clock.ts";
import { markRow } from "../shell/search/opening.ts";
import { openThread } from "../shell/state.ts";
import { ThreadPanel } from "../thread/panel.tsx";
import { ReadsDrawn, useThreadWiring } from "../thread/wiring.tsx";
import { Grip } from "./grip.tsx";
import { markOf } from "./mark.ts";
import type { Subject, ThreadShell, WantedRow } from "./state.ts";
import { useTabDrop } from "./tab-drop.ts";
import "./thread-window.css";

/** The most characters of a session's title the window's own title holds, the `…` of a cut one among them. */
const MOST_TITLE = 80;

function cutTitle(title: string): string {
  // By code points: a cut never halves a character of two units.
  const points = [...title];
  return points.length <= MOST_TITLE ? title : `${points.slice(0, MOST_TITLE - 1).join("")}…`;
}

/** The channel's and the bot's names, which the window's title ends with and the head's caption is. */
function captionOf(held: Held, channel: Hex, read: ReadingState): string {
  const bot = held.bot === undefined ? "" : shownInProse(botName(held.bot, read));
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
  // The window's own exchange and viewer: it has no GitHub panel.
  const [panels] = useState(() => {
    const exchange = mainExchange({ host, reading, link: shell.link, githubPanel: () => false });
    return { exchange, viewer: createViewer(exchange) };
  });
  const { viewer } = panels;
  // An agent's view asks through the Panels channel the person has already: a thread's window makes none.
  const [agents] = useState(
    (): Agents => ({
      host,
      link: shell.link,
      marks: shell.marks,
      gate: namedChannel(host, reading, "Open an agent from the main window once."),
    }),
  );
  // Whether the thread gives its place to an agent: its replies are then not on screen.
  const [agentShown, setAgentShown] = useState(false);
  useEffect(() => {
    // A window that ends runs no React cleanup: what the viewer asked is let go as the page goes.
    const stop = () => {
      viewer.stop();
      panels.exchange.stop();
    };
    addEventListener("pagehide", stop);
    return () => removeEventListener("pagehide", stop);
  }, [panels, viewer]);
  const { card, stores, notes, composers, files, presence, opens, openReply, menus } =
    useThreadWiring({ host, reading, link: shell.link, viewer, deletions, marks: shell.marks });
  const viewed = useSyncExternalStore(viewer.subscribe, viewer.get);
  const { target, take } = useWantedRow(shell, subject, wanted);
  const open = useSyncExternalStore(reading.subscribe, () =>
    openThread(reading.snapshot().reading, { channel, root: thread }, channel),
  );
  const caption = useSyncExternalStore(reading.subscribe, () => {
    const read = reading.snapshot().reading;
    const held = read.channels.get(channel)?.threads.get(thread);
    return held && captionOf(held, channel, read);
  });
  const title = useSyncExternalStore(reading.subscribe, () => {
    const read = reading.snapshot().reading;
    const held = read.channels.get(channel)?.threads.get(thread);
    if (!held) return undefined;
    return [cutTitle(shownTitle(held)), captionOf(held, channel, read)].filter(Boolean).join(" · ");
  });
  // The read marks are drawn from `shell.marks`, which says through its own subscription that one rose.
  useSyncExternalStore(shell.marks.subscribe, shell.marks.get);
  const mark = useSyncExternalStore(reading.subscribe, () => {
    const read = reading.snapshot().reading;
    const held = read.channels.get(channel)?.threads.get(thread);
    return held && markOf(read, channel, held, !seen || agentShown, shell.marks);
  });
  // The host window shows the title and the mark: a view's `document.title` does not reach it.
  useLayoutEffect(() => {
    if (title !== undefined) void host.reportTab({ title, ...(mark && { mark }) }).catch(() => {});
  }, [host, title, mark]);
  const place = { channel, thread };
  return (
    // A drop is the page's, not a control's. The viewer's card makes the window inert, which is not hit-testable, and a drop then lands on
    // its siblings: the handlers sit on an element that holds them all and has no box of its own.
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
            reading={reading}
            channel={channel}
            thread={open}
            presence={presence}
            files={files}
            opens={opens}
            menus={menus}
            notes={notes}
            onOpenReply={openReply}
            agents={agents}
            onAgent={setAgentShown}
            card={card}
            stop={composers.stop}
            target={target}
            onTaken={take}
            pending={<PlacePending composers={composers} stores={stores} place={place} />}
            composer={<PlaceComposer composers={composers} stores={stores} place={place} compact />}
            onAttach={() => void host.attachThread().catch(() => {})}
            {...(caption && { caption })}
            attention={mark}
            {...(id !== undefined && { grip: <Grip id={id} /> })}
          />
        )}
      </div>
      {open !== undefined && seen && !agentShown && (
        <ReadsDrawn store={reading} marks={shell.marks} channel={channel} thread={open} />
      )}
      {viewed && (
        <ViewerCard viewer={viewer} shot={viewed} reading={reading} host={host} toggles={false} />
      )}
      <DeletionAlerts deletions={deletions} />
    </div>
  );
}

/** The window's whole tree: nothing until it knows which thread it was opened with. */
export function ThreadWindow({ shell }: { shell: ThreadShell }) {
  const { subject } = useSyncExternalStore(shell.view.subscribe, shell.view.get);
  return subject && <Thread shell={shell} subject={subject} />;
}
