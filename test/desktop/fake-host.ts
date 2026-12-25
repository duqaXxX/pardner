/**
 * A fake `window.host` (design 3.4 and 6): what a page's tests answer its calls with, as
 * `test/support/memory-chat.ts` stands in for a chat. It is the product's own builder of
 * `window.host` (`app/window-host.ts`) over its own router (`app/main/router.ts`) on fixture
 * handlers, with one window of a given kind and content, so that it holds what the real host
 * holds and refuses what the real host refuses, with the router's own error text: a wrong shape,
 * a bound window's other channel; an event the kind does not hear never reaches it. Every method
 * of the kind answers with a fixture, so that a page test needs no main process and no link, and a
 * page that reaches for anything of Electron or Node finds nothing there. A call is recorded in
 * order, refused or not.
 */
import {
  type Channel,
  type Content,
  EVENT_METHODS,
  type Events,
  type HostApi,
  type Phase,
  REQUESTS,
  type Results,
  WINDOWS,
  type WindowKind,
} from "../../app/host-interface.ts";
import { createRouter, type LinkInterface, type MainHandlers } from "../../app/main/router.ts";
import { windowHost } from "../../app/window-host.ts";

/** The names `window.host` holds in a window of `kind`: a method for each request it may send and each event it hears. */
export const hostNames = (kind: WindowKind): string[] => [
  ...(WINDOWS[kind].may as readonly Channel[]).map((channel) => REQUESTS[channel].as),
  ...(WINDOWS[kind].hears as readonly (keyof Events)[]).map((event) => EVENT_METHODS[event]),
];

/** Every window kind of the contract. */
export const KINDS = Object.keys(WINDOWS) as WindowKind[];

/** The answer of each request, by its method name, as data (a fixture crosses into the page's process). */
export type Fixtures = { [C in Channel as (typeof REQUESTS)[C]["as"]]?: Results[C] };

/** The window the page is in: its kind (the main window by default) and, for a bound kind, the content it was opened with. */
export interface PageWindow {
  kind?: WindowKind;
  content?: Content;
  /** The methods held from the page's start, for what a case tells it before it is answered; `release` answers them. */
  held?: string[];
}

/** A call a page made: the method and its argument (undefined for a method that takes none). */
export interface Call {
  method: string;
  argument: unknown;
  /** The page's document as it was when the call was made, kept by a page test's preload for a print. */
  document?: string;
}

/** The events a test emits: the gate is the phase's, so `link:phase` publishes both (as the real host does). */
export type Emitted = Exclude<keyof Events, "link:gate">;

export interface FakeHost {
  /** What the page sees as `window.host`: the methods of its kind alone, typed whole for the tests that drive any kind. */
  host: HostApi;
  /** The calls made so far, oldest first. */
  calls: Call[];
  /** Replaces the answers of the methods named; the others keep theirs. */
  set(fixtures: Fixtures): void;
  /** Delivers an event to the listeners of the event's method, if the window's kind hears it. */
  emit<E extends Emitted>(event: E, payload: Events[E]): void;
}

/**
 * A host that answers with `fixtures`. A method with no fixture rejects, and so does a call the
 * router refuses for a window of this kind and content. The recovery key is answered null unless
 * a `sheet` phase was emitted, as in the real host.
 */
export function fakeHost(fixtures: Fixtures = {}, window: PageWindow = {}): FakeHost {
  const kind = window.kind ?? "main";
  const answers = new Map<string, unknown>(Object.entries(fixtures));
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const calls: Call[] = [];
  const handlers = (to: "main" | "link") =>
    Object.fromEntries(
      Object.values(REQUESTS)
        .filter((request) => request.to === to)
        .map(({ as }) => [
          as,
          () => {
            if (!answers.has(as)) throw new Error(`the fake host: no fixture for ${as}`);
            return structuredClone(answers.get(as));
          },
        ]),
    );
  const router = createRouter({
    main: handlers("main") as unknown as MainHandlers,
    link: handlers("link") as unknown as LinkInterface,
  });
  router.add(
    {
      id: 1,
      send: (channel, payload) => {
        for (const listener of listeners.get(channel) ?? []) listener(payload);
      },
      once: () => {},
      on: () => {},
    },
    kind,
    window.content,
  );
  const from = { id: 1, origin: WINDOWS[kind].origin as string };

  const host = windowHost(kind, {
    request: (channel, args) => {
      calls.push({ method: REQUESTS[channel].as, argument: args[0] });
      return router.route(from, channel, [...args]);
    },
    listen: (event, heard) => {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(heard);
      return () => void set.delete(heard);
    },
  });
  return {
    host: host as unknown as HostApi,
    calls,
    set: (more) => {
      for (const [method, answer] of Object.entries(more)) answers.set(method, answer);
    },
    emit: (event, payload) =>
      event === "link:phase"
        ? router.publishPhase(payload as Phase)
        : router.deliver(event, payload as never),
  };
}
