/**
 * What the main window's shell holds of the host (plan 4), in plain stores started by the entry module before anything is drawn: the main
 * process tells a window's state events once, when its page has loaded, and the preload keeps none, so a listener set by a component
 * would miss them. No DOM here: the appearance is shown by what the owner gives.
 */
import type {
  AppUpdate,
  ChannelsState,
  DevicesState,
  Events,
  HostApi,
  Phase,
  Prefs,
} from "../../host-interface.ts";
import type { OpenPanel } from "../panels/column/side.ts";
import { startReadMarks } from "../requests/board/read-marks.ts";
import { createReveal, type RevealRequest, type RevealTarget } from "../shared/column/reveal.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import { sidebarSource } from "../shared/reading/sidebar-source.ts";
import { startReading } from "../shared/reading/store.ts";
import { isWord } from "../shared/reading/thread.ts";
import { FIRST_LIGHT, type Light } from "../sidebar/model/light.ts";
import type { ThreadPlace } from "./search/thread-place.ts";

export interface LinkState {
  readonly phase: Phase;
  readonly light: Light;
  /** A dial reached the relay with the pinned key. */
  readonly reachable: boolean;
  /** The relay the link last named, kept when it names none: a cancelled setup's form is filled from it. */
  readonly relay?: NonNullable<Events["link:relay"]["relay"]>;
  readonly devices?: DevicesState;
  readonly channels?: ChannelsState;
  /** The bots the relay says are connected; none before the link has said, null when it does not know. */
  readonly present?: Events["link:present"];
  /** The app's own update, which the main process alone holds and tells in `versions:changed`: heard here, before the first draw, for the sidebar's dot. */
  readonly appUpdate?: AppUpdate;
  /** What the window was opened with, or opened again with: a new object each time. `inChannel` is the menu bar panel's `#channel`. */
  readonly target?: {
    readonly channel: Hex;
    readonly thread?: string | undefined;
    readonly inChannel?: boolean | undefined;
  };
}

/** A thread the person chose, by its channel and its key. */
export interface ThreadChoice {
  readonly channel: Hex;
  readonly root: string;
}

/** The threads that have their own window (#115), as the main process tells them, and the ask for a thread's window. */
export function startThreadWindows(host: Pick<HostApi, "onDetached" | "openWindow">) {
  const keyOf = (channel: string, thread: string) => `${channel}/${thread}`;
  const state = held<{ detached: ReadonlySet<string> }>({ detached: new Set() });
  host.onDetached((set) =>
    state.put({ detached: new Set(set.map(({ channel, thread }) => keyOf(channel, thread))) }),
  );
  return {
    has: ({ channel, root }: ThreadChoice) => state.get().detached.has(keyOf(channel, root)),
    /** The roots of `channel`'s threads that have their own window. */
    rootsIn: (channel: string): string[] =>
      [...state.get().detached].flatMap((key) =>
        key.startsWith(`${channel}/`) ? [key.slice(channel.length + 1)] : [],
      ),
    subscribe: state.subscribe,
    /** Opens the thread's window, or raises the one it has, at the row `place` names. */
    open({ channel, root }: ThreadChoice, place?: ThreadPlace): void {
      const content = { kind: "thread" as const, channel, thread: root, ...place };
      void host.openWindow({ content }).catch(() => {});
    },
  };
}

export type ThreadWindows = ReturnType<typeof startThreadWindows>;

/** What every window that draws a thread reads of the link. */
export type ThreadLink = Pick<LinkState, "light" | "present" | "devices" | "channels">;

/** Tells `put` of each change of `ThreadLink`'s parts, as the main process tells them. */
export function followThreadLink(
  host: Pick<HostApi, "onLight" | "onPresent" | "onDevices" | "onChannels">,
  put: (change: Partial<ThreadLink>) => void,
): void {
  host.onLight((light) => put({ light }));
  host.onDevices((devices) => put({ devices }));
  host.onChannels((channels) => put({ channels }));
  host.onPresent((present) => put({ present }));
}

/** Puts the link's phase, what a thread reads of it and the relay's answer into `put` as the events arrive. */
export function followAppLink(
  host: Pick<HostApi, "onPhase" | "onLight" | "onDevices" | "onChannels" | "onPresent" | "onRelay">,
  put: (change: Partial<LinkState>) => void,
) {
  host.onPhase((phase) => put({ phase }));
  followThreadLink(host, put);
  host.onRelay(({ reachable, relay }) => put({ reachable, ...(relay && { relay }) }));
}

/** A value and its listeners, as `useSyncExternalStore` takes them. */
export function held<T extends object>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    put(change: Partial<T>) {
      value = { ...value, ...change };
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/**
 * What the right column was asked for. The chosen thread: a summary's click or the window's opening sets it; the person lets it go by
 * closing the column or by choosing another channel. And the panel asked for over it, none for the thread's own (`panels/column/side.ts`
 * says what is then drawn). A search result of the thread may bring a request for a row of the thread's list: it is held beside the thread
 * it goes with, until the panel has taken it, and goes when the thread changes or closes. A thread of `windows`, those with a window of
 * their own, is never taken: choosing it raises its window, and a set that names the chosen one closes the column, however it came to be
 * chosen.
 */
export function threadChoice(windows?: ThreadWindows) {
  const state = held<{
    thread: ThreadChoice | undefined;
    panel: OpenPanel | undefined;
    target: RevealTarget | undefined;
    opened: number;
  }>({
    thread: undefined,
    panel: undefined,
    target: undefined,
    opened: 0,
  });
  let openings = 0;
  windows?.subscribe(() => {
    const { thread } = state.get();
    if (thread && windows.has(thread))
      state.put({ thread: undefined, panel: undefined, target: undefined });
  });
  /** Whether the thread's own window was raised instead, at `place`'s row: the column is then left as it was. */
  const choose = (thread: ThreadChoice, request?: RevealRequest, place?: ThreadPlace): boolean => {
    if (windows?.has(thread)) {
      windows.open(thread, place);
      return true;
    }
    const target = request && { n: ++openings, request };
    state.put({ thread, panel: undefined, target, opened: state.get().opened + 1 });
    return false;
  };
  return {
    get: () => state.get().thread,
    panel: () => state.get().panel,
    target: () => state.get().target,
    /** Raised by each opening in the column, with a `request` or without: what stands in the thread's place gives it back. */
    opened: () => state.get().opened,
    subscribe: state.subscribe,
    /** An opened thread takes the column, also the one that was open under a panel; with a `request` for its list, which a thread opened any other way never has. */
    choose,
    /** For who asks for the thread's conversation (`#channel`): the column takes it, but for a thread with a window, which is not raised. */
    chooseInChannel: (thread: ThreadChoice) => {
      if (!windows?.has(thread)) choose(thread);
    },
    /** The panel has taken opening `n`'s request: a panel that draws again for the thread does not repeat it. */
    take: (n: number) => {
      if (state.get().target?.n === n) state.put({ target: undefined });
    },
    /** Its asker no longer wants `request`. */
    drop: (request: RevealRequest) => {
      if (state.get().target?.request === request) state.put({ target: undefined });
    },
    /** A panel over the thread, or none: back to the thread's. */
    show: (panel: OpenPanel | undefined) => state.put({ panel }),
    /** The column's close button and its Escape: the panel and the thread. */
    close: () => state.put({ thread: undefined, panel: undefined, target: undefined }),
    /** The person's choice of channel is now `channel`. Never the channel on screen, which a reset empties. */
    follow(channel: Hex | undefined) {
      const { thread } = state.get();
      if (thread && channel !== undefined && thread.channel !== channel)
        state.put({ thread: undefined, target: undefined });
    },
  };
}

/**
 * The key of the thread the window has open: the chosen one while its channel is `shown` (on the sessions board, the thread's own) and
 * holds it, unless it settled as a typed word.
 */
export function openThread(
  reading: ReadingState,
  chosen: ThreadChoice | undefined,
  shown: Hex | undefined,
): string | undefined {
  if (!chosen || chosen.channel !== shown) return undefined;
  const thread = reading.channels.get(chosen.channel)?.threads.get(chosen.root);
  return thread && !isWord(thread) ? thread.key : undefined;
}

function startLink(host: HostApi, choice: ReturnType<typeof threadChoice>) {
  const state = held<LinkState>({
    phase: { is: "starting" },
    light: FIRST_LIGHT,
    reachable: false,
  });
  followAppLink(host, state.put);
  host.onVersions(({ appUpdate }) => state.put({ ...(appUpdate && { appUpdate }) }));
  const opened = () =>
    void host
      .windowContent()
      .then((content) => {
        if (content?.kind !== "main") return;
        const { channel, thread, inChannel } = content;
        if (thread !== undefined)
          (inChannel ? choice.chooseInChannel : choice.choose)({ channel, root: thread });
        state.put({ target: content });
      })
      .catch(() => {});
  host.onContentChanged(opened);
  opened();
  return { get: state.get, subscribe: state.subscribe };
}

/** The repository the owner picked in the GitHub panel of a channel and a bot, as this Mac keeps it: a subfolder's name. */
export interface RepositoryPicks {
  of(channel: string, bot: string): string | undefined;
  subscribe(listener: () => void): () => void;
  /** Only a choice in the panel's menu writes a pick: no answer of a bot replaces or removes one. */
  pick(channel: string, bot: string, name: string): void;
}

/**
 * This Mac's column widths, its appearance, whether the GitHub panel is offered, the channel last on screen, the
 * repositories picked in the GitHub panel and the usage boxes left open, with the sidebar's sections open in this window, which are
 * never written: every section is closed when the window opens. `remember`
 * writes nothing before the first read of the settings (as `startReadMarks` does): a write in flight when it lands would make `heard`
 * skip the file's widths. A width settled before that read still can.
 */
export function startLayout(
  host: Pick<HostApi, "prefs" | "setPrefs" | "onPrefs">,
  appearance: (prefs: Prefs) => void,
) {
  // The GitHub switch is off until the settings are read, so that no button the owner turned off is drawn for a moment.
  const state = held<
    Pick<
      Prefs,
      | "columns"
      | "githubPanel"
      | "lastChannel"
      | "githubRepositories"
      | "openUsage"
      | "stateFilters"
    > & {
      open: readonly string[];
    }
  >({
    open: [],
    columns: {},
    githubPanel: false,
  });
  let resizing = false;
  let writing = 0;
  let read = false;
  let queue: Promise<unknown> = Promise.resolve();
  /** One write at a time, in the order made; a refused one leaves the page's own choice until it reloads. */
  const write = (change: Parameters<HostApi["setPrefs"]>[0]) => {
    writing += 1;
    queue = queue
      .then(() => host.setPrefs(change))
      .catch(() => {})
      .then(() => {
        writing -= 1;
      });
  };
  const heard = (prefs: Prefs) => {
    appearance(prefs);
    // Settings alone writes it, so what is heard is the newest.
    state.put({ githubPanel: prefs.githubPanel });
    // While the page writes or a drag is on, what is heard of its widths is older than its own, or their echo.
    if (!resizing && writing === 0) state.put({ columns: prefs.columns });
    const first = !read;
    read = true;
    // As the widths: while the page writes, what is heard is older than its own.
    if (prefs.githubRepositories !== undefined && (first || writing === 0))
      state.put({ githubRepositories: prefs.githubRepositories });
    if (prefs.openUsage !== undefined && (first || writing === 0))
      state.put({ openUsage: prefs.openUsage });
    // A filter changed before the first read, by a thread opened as the window loads, stands over the file's and is written now.
    const early = first ? state.get().stateFilters : undefined;
    if (early) write({ stateFilters: early });
    if (prefs.stateFilters !== undefined && (first || writing === 0))
      state.put({
        stateFilters: { ...prefs.stateFilters, ...early },
      });
    const { lastChannel: mine } = state.get();
    // The first read: a channel chosen before it is newer than the file's, and written now; later ones follow the file as the widths do.
    if (first && mine !== undefined) {
      if (mine !== prefs.lastChannel) write({ lastChannel: mine });
    } else if (prefs.lastChannel !== undefined && (first || writing === 0)) {
      state.put({ lastChannel: prefs.lastChannel });
    }
  };
  host.onPrefs(heard);
  void host
    .prefs()
    .then(heard)
    .catch(() => {});
  const putPicks = (githubRepositories: NonNullable<Prefs["githubRepositories"]>) => {
    state.put({ githubRepositories });
    write({ githubRepositories });
  };
  const putOpenUsage = (openUsage: string[]) => {
    state.put({ openUsage });
    write({ openUsage });
  };
  const picks: RepositoryPicks = {
    of: (channel, bot) => state.get().githubRepositories?.[`${channel}/${bot}`],
    subscribe: state.subscribe,
    pick: (channel, bot, name) =>
      putPicks({ ...state.get().githubRepositories, [`${channel}/${bot}`]: name }),
  };
  return {
    get: state.get,
    subscribe: state.subscribe,
    picks,
    /** The picks of the channels `keep` says no to are removed; with none to remove, nothing is written. */
    keepPicks(keep: (channel: string) => boolean) {
      const held = Object.entries(state.get().githubRepositories ?? {});
      const kept = held.filter(([key]) => keep(key.slice(0, key.indexOf("/"))));
      if (kept.length < held.length) putPicks(Object.fromEntries(kept));
    },
    /** A usage box, named by its `bots`, is now open or closed. */
    foldUsage(bots: readonly string[], open: boolean) {
      const rest = (state.get().openUsage ?? []).filter((bot) => !bots.includes(bot));
      putOpenUsage(open ? [...rest, ...bots] : rest);
    },
    /** The conversation of `channel` now shows `states`. */
    filterStates(channel: string, states: NonNullable<Prefs["stateFilters"]>[string]) {
      state.put({ stateFilters: { ...state.get().stateFilters, [channel]: states } });
      // Before the first read the change waits for it, as a width does (`startLayout`).
      if (read) write({ stateFilters: { [channel]: states } });
    },
    /** No usage box stays open; with none open, nothing is written. */
    forgetUsage() {
      if (state.get().openUsage?.length) putOpenUsage([]);
    },
    openSections(open: string[]) {
      state.put({ open });
    },
    /** The channel on screen is now `channel`: kept in the page, and written once the settings are read, when it differs from what is held. */
    remember(channel: string) {
      if (state.get().lastChannel === channel) return;
      state.put({ lastChannel: channel });
      if (read) write({ lastChannel: channel });
    },
    /** A width under the pointer or a key: not written until `settle`. */
    size(change: (now: Prefs["columns"]) => Prefs["columns"]) {
      resizing = true;
      state.put({ columns: change(state.get().columns) });
    },
    settle() {
      if (!resizing) return;
      resizing = false;
      const chosen = Object.entries(state.get().columns).filter(([, width]) => width !== undefined);
      write({ columns: Object.fromEntries(chosen.map(([name, w]) => [name, Math.round(w)])) });
    },
  };
}

/**
 * Starts the main window's stores and asks the link to say again what a window opened late or reloaded has not heard (`link:sync`). Call
 * it while the entry module is evaluated, before `createRoot`.
 */
export function startShell(host: HostApi, appearance: (prefs: Prefs) => void) {
  const reading = startReading(host, { messages: true, pages: true });
  const threadWindows = startThreadWindows(host);
  const thread = threadChoice(threadWindows);
  const shell = {
    host,
    link: startLink(host, thread),
    thread,
    threadWindows,
    reading,
    layout: startLayout(host, appearance),
    source: sidebarSource(reading),
    /** What the channel on screen tells the older history, whose first page the start cover waits for. */
    pages: reading.pages,
    /** Sends the conversation to a thread's message (the sessions board's `#channel`). */
    reveal: createReveal(),
    /** What the owner has read of each session on this Mac, written also by each thread's window (#115). */
    marks: startReadMarks(host),
  };
  void host.sync().catch(() => {});
  return shell;
}

export type Shell = ReturnType<typeof startShell>;
