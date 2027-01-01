import { toHex } from "../../src/protocol/bytes.ts";
import { rowOf } from "../../src/protocol/items.ts";
import type { RowName } from "../../src/protocol/table.ts";
import {
  type ArgOf,
  type Binding,
  bindingOf,
  type Channel,
  type ChannelsState,
  type Content,
  EVENT_STATE,
  type Events,
  holds,
  kindOf,
  type Phase,
  REQUESTS,
  type Reading,
  type Results,
  senderMayCall,
  WINDOWS,
  type WindowKind,
} from "../host-interface.ts";

/** What a handler learns of the window that sent a message: the router has checked it. */
export interface Sender {
  id: number;
  kind: WindowKind;
  /** What the window was opened with and is held to (`bindingOf`); null for a window held to nothing. */
  binding: Binding | null;
}

export type Methods<To extends "main" | "link"> = {
  [C in Channel as (typeof REQUESTS)[C]["to"] extends To ? (typeof REQUESTS)[C]["as"] : never]: (
    from: Sender,
    argument: ArgOf<C>,
  ) => Results[C] | Promise<Results[C]>;
};
/** What the main process answers, one method per request that is its own (B3b implements it). */
export type MainHandlers = Methods<"main">;
/** What the link answers, one method per request that is its own (P1 implements it). */
export type LinkInterface = Methods<"link">;

/** A message the router refused. Its text names the channel and the cause, never the argument. */
export class Refusal extends Error {
  override name = "Refusal";
  constructor(channel: Channel | undefined, cause: string) {
    super(channel === undefined ? `refused: ${cause}` : `refused: ${channel} (${cause})`);
  }
}

/** A table of handlers that refuse every request of `to` with a typed error: the part that builds it replaces its methods. */
export function unbuilt<To extends "main" | "link">(to: To): Methods<To> {
  return Object.fromEntries(
    Object.entries(REQUESTS)
      .filter(([, request]) => request.to === to)
      .map(([channel, request]) => [
        request.as,
        () => {
          throw new Refusal(channel as Channel, "not built");
        },
      ]),
  ) as unknown as Methods<To>;
}

/** What a window needs of its `WebContents`: its id, its events, when its page has loaded and when it ends. */
export interface Target {
  id: number;
  send(channel: string, payload: unknown): void;
  once(event: "destroyed", listener: () => void): unknown;
  /** Each load: a page that loads again has lost what it was told. */
  on(event: "did-finish-load", listener: () => void): unknown;
}

/** What the router reads of a request's event: who sent it, and from which origin. */
export interface InvokeEvent {
  sender: { id: number };
  /** Null once the frame that sent has navigated or gone. */
  senderFrame: { origin: string } | null;
}

/** What `installRouters` needs of the shell's ipc (Electron's `ipcMain`): a handler for each request by its channel. */
export interface Ipc {
  handle(channel: string, listener: (event: InvokeEvent, ...args: unknown[]) => unknown): void;
}

/** The events `deliver` does not take: `publishPhase` sends them, so that the gate and the sheet follow the phase. */
type Published = "link:phase" | "link:gate";

/**
 * A copy that nothing can change: the window's binding and content outlive every handler that reads
 * them. A content is plain objects, arrays and primitives.
 */
function frozen<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  const copy = Array.isArray(value)
    ? value.map(frozen)
    : Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, frozen(inner)]));
  return Object.freeze(copy) as T;
}

/** What the menu panel needs of a phase (design 3.5): the panel follows the main window's gate. */
export function gateOf(phase: Phase): Events["link:gate"] {
  return phase.is === "paired" || phase.is === "starting" ? phase.is : "not-ready";
}

/** The entry of one channel alone of a table by channel. */
const entryOf = <T>(table: Record<string, T>, channel: string | undefined): Record<string, T> =>
  channel !== undefined && Object.hasOwn(table, channel) ? { [channel]: table[channel] as T } : {};

/** The views of a delivery that carry no channel's text: the link's own. */
const OWN_VIEWS = new Set(
  "read incarnation rest present give-back refused put-back fault update-needed".split(" "),
);
/** What the link read that holds no channel's text. */
const OWN_READING = new Set<Reading["is"]>([
  "loaded",
  "reset",
  "unreached",
  "reached",
  "names",
  "profile",
]);

/**
 * What of an event an issue window is told (P8 design, "The issue window"): it can write what it
 * reads to a public repository, so it hears its bound channel's outbox and messages alone, by a
 * list of what may pass. A view it turns out to need is added here by name. Undefined: nothing.
 */
function seenByIssue(
  event: "link:channels" | "link:reading",
  payload: unknown,
  channel: string | undefined,
): unknown {
  const bound = (value: unknown): boolean => {
    const of = (value as { channel?: unknown } | null)?.channel;
    return of instanceof Uint8Array && toHex(of) === channel;
  };
  if (event === "link:channels") {
    // Each field by name, the channel-naming ones cut to the bound channel: a field added to `ChannelsState` is told to no issue window until it is listed here.
    const state = payload as ChannelsState;
    const mine = (id: string | undefined) => id !== undefined && id === channel;
    return {
      outboxes: entryOf(state.outboxes, channel),
      undelivered: entryOf(state.undelivered, channel),
      unreadable: state.unreadable.filter(mine),
      ...(mine(state.creating) && { creating: state.creating }),
      ...(state.refusal && mine(state.refusal.channel) && { refusal: state.refusal }),
    } satisfies ChannelsState;
  }
  const reading = payload as Reading;
  if (reading.is === "delivered") {
    const views = reading.views.filter((view) => {
      const kind = (view as { do?: unknown }).do;
      if (kind === "message" || kind === "deletion") return bound(view);
      return typeof kind === "string" && OWN_VIEWS.has(kind);
    });
    return views.length === 0 ? undefined : { is: "delivered", views };
  }
  if (reading.is === "page" || reading.is === "dropped")
    return bound(reading.value) ? reading : undefined;
  // Its positions name every channel; an issue window tells of nothing by them.
  if (reading.is === "loaded") return { is: "loaded" };
  return OWN_READING.has(reading.is) ? reading : undefined;
}

/** The names and settings the relay refused, which a Settings window's panes say (messages design 10): all it is told of. */
function seenBySettings(state: ChannelsState): ChannelsState {
  const panes: readonly (RowName | undefined)[] = ["person", "device", "sidebar"];
  return {
    outboxes: {},
    unreadable: [],
    undelivered: Object.fromEntries(
      Object.entries(state.undelivered).flatMap(([channel, items]) => {
        const kept = items.filter((item) => !item.targets && panes.includes(rowOf(item)));
        return kept.length === 0 ? [] : [[channel, kept]];
      }),
    ),
  };
}

/** `state` without the refused items of `names`, which another window says. */
function saidElsewhere(state: ChannelsState, names: ReadonlySet<string>): ChannelsState {
  return {
    ...state,
    undelivered: Object.fromEntries(
      Object.entries(state.undelivered).flatMap(([channel, items]) => {
        const kept = items.filter((item) => !names.has(item.name));
        return kept.length === 0 ? [] : [[channel, kept]];
      }),
    ),
  };
}

export interface Router {
  /**
   * Registers a window before its page loads, so that its first message is heard, and so that the
   * last state it hears of (`EVENT_STATE`) reaches it when the page has loaded; a window added after
   * its load is told nothing. The binding of a window is computed from its content here and kept
   * with it, the content itself is not (the page takes it with `window:content`, once); an `issue`
   * window added with no content has no binding and may send nothing.
   */
  add(target: Target, kind: WindowKind, content?: Content): void;
  /** Checks and answers one message; throws a `Refusal` for each that fails a check. */
  route(
    from: { id: number; origin: string | undefined },
    channel: string,
    args: unknown[],
  ): Promise<unknown>;
  /** Whether the window `id` is registered here: one that ended is not. */
  holds(id: number): boolean;
  /** Sends an event to every window whose kind hears it, and to no other, an issue window's cut to its channel; a state is kept for the windows opened later. */
  deliver<E extends Exclude<keyof Events, Published>>(event: E, payload: Events[E]): void;
  /** Sends an event to one window, if its kind hears it: an announcement that is that window's alone, and never kept. */
  deliverTo<E extends Exclude<keyof Events, Published>>(
    id: number,
    event: E,
    payload: Events[E],
  ): void;
  /** Delivers the phase (the main window's alone) and the gate derived from it (the panel's). */
  publishPhase(phase: Phase): void;
  /** The last payload of a state event, for what the main process itself reads of the link; undefined before the first. */
  latest<E extends keyof Events>(event: E): Events[E] | undefined;
  /** Whether a window of `kind` is registered: one that ended is not. */
  has(kind: WindowKind): boolean;
  /** Told of the kind of each window that ends, after it is no longer registered. */
  onEnd(listener: (kind: WindowKind) => void): void;
}

/** The router (design 3.5, 4.1): sender, shape, kind and binding are checked before a handler hears of a message. */
export function createRouter(handlers: { main: MainHandlers; link: LinkInterface }): Router {
  const windows = new Map<number, Sender & { target: Target }>();
  // The last payload of each state event, replaced by the next, for the windows opened later.
  const last = new Map<keyof Events, unknown>();
  // The refusals each Settings window was last told of, by channel and name alone: it takes no other off the link.
  const toldRefused = new Map<number, ReadonlySet<string>>();
  // The names of the items each Settings and form window's own sends queued.
  const queued = new Map<number, Set<string>>();
  const endings: ((kind: WindowKind) => void)[] = [];

  const route: Router["route"] = async (from, name, args) => {
    // The name is the sender's: only an own property of the table is a channel.
    if (!Object.hasOwn(REQUESTS, name)) throw new Refusal(undefined, "unknown channel");
    const channel = name as Channel;
    const request = REQUESTS[channel];
    const window = windows.get(from.id);
    const kind = from.origin === undefined ? undefined : kindOf(from.origin);
    if (window === undefined || kind !== window.kind) throw new Refusal(channel, "wrong sender");
    const [argument] = args;
    const fits = request.arg === null ? argument === undefined : request.arg.is(argument);
    if (!fits || args.length > (request.arg === null ? 0 : 1))
      throw new Refusal(channel, "wrong shape");
    if (!senderMayCall(kind, window.binding, channel, argument, queued.get(from.id)))
      throw new Refusal(channel, "not allowed");
    if (kind === "settings" && channel === "channels:acknowledge") {
      const { channel: of, names } = argument as ArgOf<"channels:acknowledge">;
      const told = toldRefused.get(from.id);
      if (!names.every((name) => told?.has(`${of} ${name}`)))
        throw new Refusal(channel, "not allowed");
    }
    // The recovery key is answered only while a sheet shows: no other phase asks the link for it.
    if (
      channel === "pairing:recovery-key" &&
      holds(last.get("link:phase") as Phase | undefined) !== "sheet"
    )
      return null;
    const table = handlers[request.to] as Record<string, (...call: unknown[]) => unknown>;
    const handle = table[request.as];
    if (handle === undefined) throw new Refusal(channel, "not built");
    const { target: _, ...sender } = window;
    const answer = await handle(sender, argument);
    const sent = answer as { is?: unknown; name?: unknown } | null | undefined;
    if ((kind === "settings" || kind === "form") && sent?.is === "queued")
      if (typeof sent.name === "string")
        queued.set(from.id, (queued.get(from.id) ?? new Set()).add(sent.name));
    return answer;
  };

  // Every event leaves through here: what a window does not hear, or may not see, is not sent.
  const tell = (
    { kind, binding, target }: Sender & { target: Target },
    event: keyof Events,
    payload: unknown,
  ) => {
    if (!(WINDOWS[kind].hears as readonly string[]).includes(event)) return;
    if (kind === "settings" && event === "link:channels") {
      const seen = seenBySettings(payload as ChannelsState);
      const keys = Object.entries(seen.undelivered).flatMap(([channel, items]) =>
        items.map(({ name }) => `${channel} ${name}`),
      );
      toldRefused.set(target.id, new Set(keys));
      target.send(event, seen);
      return;
    }
    if (kind === "main" && event === "link:channels") {
      // What an open Settings window wrote is said there alone (messages design 10).
      const theirs = [...windows.values()]
        .filter((one) => one.kind === "settings")
        .flatMap((one) => [...(queued.get(one.id) ?? [])]);
      target.send(
        event,
        theirs.length ? saidElsewhere(payload as ChannelsState, new Set(theirs)) : payload,
      );
      return;
    }
    if (kind !== "issue" || (event !== "link:channels" && event !== "link:reading")) {
      target.send(event, payload);
      return;
    }
    const seen = seenByIssue(event, payload, binding?.channel);
    if (seen !== undefined) target.send(event, seen);
  };
  const send = <E extends keyof Events>(event: E, payload: Events[E]) => {
    if (EVENT_STATE[event]) last.set(event, payload);
    for (const window of windows.values()) tell(window, event, payload);
  };

  return {
    add(target, kind, content) {
      if (content !== undefined && content.kind !== kind)
        throw new Error(`a ${kind} window cannot hold the content of a ${content.kind} one`);
      const own = content === undefined ? null : frozen(content);
      const binding = own === null ? null : Object.freeze(bindingOf(own));
      const window = { id: target.id, kind, binding, target };
      windows.set(target.id, window);
      target.once("destroyed", () => {
        windows.delete(target.id);
        toldRefused.delete(target.id);
        queued.delete(target.id);
        for (const listener of endings) listener(kind);
      });
      target.on("did-finish-load", () => {
        for (const [event, payload] of last) tell(window, event, payload);
      });
    },
    route,
    holds: (id) => windows.has(id),
    deliver: send,
    deliverTo(id, event, payload) {
      const window = windows.get(id);
      if (window !== undefined) tell(window, event, payload);
    },
    publishPhase(phase) {
      send("link:phase", phase);
      send("link:gate", gateOf(phase));
    },
    latest: <E extends keyof Events>(event: E) => last.get(event) as Events[E] | undefined,
    has: (kind) => [...windows.values()].some((window) => window.kind === kind),
    onEnd: (listener) => void endings.push(listener),
  };
}

/**
 * One message answered by the router that holds the sending page, among those of the app's persons (persons design, P3). A page
 * none holds is refused by the first, as any router refuses a page it does not know.
 */
export function routeAmong(
  routers: Iterable<Router>,
  from: Parameters<Router["route"]>[0],
  channel: string,
  args: unknown[],
): Promise<unknown> {
  const all = [...routers];
  const router = all.find((one) => one.holds(from.id)) ?? (all[0] as Router);
  return router.route(from, channel, args);
}

/** Registers every request of the contract on the ipc, once: it takes one handler for a channel, whatever the persons. */
export function installRouters(ipc: Ipc, routers: () => Iterable<Router>): void {
  for (const channel of Object.keys(REQUESTS))
    ipc.handle(channel, (event, ...args) =>
      routeAmong(
        routers(),
        { id: event.sender.id, origin: event.senderFrame?.origin },
        channel,
        args,
      ),
    );
}
