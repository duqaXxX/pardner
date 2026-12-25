/**
 * What a thread's own window (#115) holds of the host, started by the entry module before anything is drawn, as the shell's stores are:
 * the reading with the history of its one thread, the link's state, what the window was opened with, whether the main process says it is seen
 * and whether it holds two or more tabs. It never drops the older history, and it closes the window, which attaches nothing, once the thread or its channel is deleted.
 */
import type { Content, HostOf } from "../../host-interface.ts";
import { startReadMarks } from "../requests/board/read-marks.ts";
import { closeWindow } from "../shared/host.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { type ReadingStore, startReading } from "../shared/reading/store.ts";
import { held } from "../shared/store.ts";
import { followThreadLink, type ThreadLink } from "../shell/state.ts";
import { FIRST_LIGHT } from "../sidebar/model/light.ts";
import { threadHost } from "./thread-host.ts";

/** The row of the thread's list a search result names, as the content has it; `n` is one for each time the window was asked for one. */
export interface WantedRow {
  readonly n: number;
  readonly row: string;
  readonly unfold?: string | undefined;
  /** The row holds the hit itself, and is marked. */
  readonly exact: boolean;
  /** What was searched, where it is the hit: its step opens and marks it. */
  readonly words?: string | undefined;
}

export interface Subject {
  readonly channel: Hex;
  /** The key of the thread's opening message. */
  readonly thread: string;
}

/**
 * Calls `close` once when the thread's channel is deleted, or when a thread held in a reading of one `generation` is gone in the same
 * one: a reconnection and a link restart raise the generation, so an emptied reading closes nothing. What it gives back ends the watch.
 */
export function closeWhenDeleted(
  reading: Pick<ReadingStore, "subscribe" | "snapshot">,
  { channel, thread }: Subject,
  close: () => void,
): () => void {
  let heldAt: number | undefined;
  let off: (() => void) | undefined;
  let closed = false;
  const look = () => {
    if (closed) return;
    const { erased, generation, channels } = reading.snapshot().reading;
    const holds = channels.get(channel)?.threads.has(thread) === true;
    if (holds) heldAt = generation;
    if (!erased.has(channel) && (holds || heldAt !== generation)) return;
    closed = true;
    off?.();
    close();
  };
  off = reading.subscribe(look);
  look();
  return () => {
    closed = true;
    off?.();
  };
}

/** Starts the window's stores on `pageHost` and asks what it was opened with; call it once, before anything is drawn. */
export function startThreadWindow(pageHost: HostOf<"thread">) {
  const host = threadHost(pageHost);
  const reading = startReading(host, {
    messages: true,
    pages: { page: host.page, floor: host.floor },
  });
  const link = held<ThreadLink>({ light: FIRST_LIGHT });
  followThreadLink(host, link.put);
  const view = held<{
    subject: Subject | undefined;
    wanted: WantedRow | undefined;
    seen: boolean;
    tabbed: boolean;
    /** This page's own view id, told once at its load: what a dragged tab carries. */
    id: number | undefined;
  }>({ subject: undefined, wanted: undefined, seen: false, tabbed: false, id: undefined });
  // Not seen until the main process says so: it tells at each load of the page, and at each change.
  host.onSeen((seen) => view.put({ seen }));
  // Told the same way: with two or more tabs the strip over the page holds the traffic lights and moves the window.
  host.onTabbed((tabbed) => view.put({ tabbed }));
  host.onView((id) => view.put({ id }));
  const close = () => closeWindow(host);
  let asked = 0;

  /** Takes what the window was opened with: the thread once, which its window keeps, and the row of each time it was asked for one. */
  const take = (content: Content) => {
    if (content.kind !== "thread") return;
    const { channel, thread, row, unfold, exact, words } = content;
    if (view.get().subject === undefined) {
      view.put({ subject: { channel, thread } });
      // Asked without waiting for the thread to be held: a window opened on an old thread holds none of it.
      reading.pages?.open({ channel, thread });
      closeWhenDeleted(reading, { channel, thread }, close);
    }
    const at = row ?? unfold;
    if (at !== undefined)
      view.put({ wanted: { n: ++asked, row: at, unfold, exact: exact === true, words } });
  };
  const pull = () => host.windowContent().catch(() => null);
  // Raised again: the content is new only when the window was asked for something.
  host.onContentChanged(() => void pull().then((content) => content && take(content)));
  void pull().then((content) => {
    // With nothing to draw, the window goes.
    if (content?.kind === "thread") take(content);
    else if (view.get().subject === undefined) close();
  });
  const shell = {
    host,
    reading,
    link: { get: link.get, subscribe: link.subscribe },
    view: { get: view.get, subscribe: view.subscribe },
    /** This window marks its own thread; the main process merges what each window writes. */
    marks: startReadMarks(host),
  };
  void host.sync().catch(() => {});
  return shell;
}

export type ThreadShell = ReturnType<typeof startThreadWindow>;
