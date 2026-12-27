/**
 * The main process's side of the link (P1 design 2.1): the `LinkInterface` of `router.ts`, each request posted to the link's process
 * and answered by its `result`, and the link's events handed to the router. A link that ends is forked again. An argument or a payload
 * may hold message text or a secret (design 3.4): nothing of either is kept after it went on, and nothing is printed.
 */
import {
  failedPhase,
  type LinkChannel,
  type Phase,
  REQUESTS,
  type Results,
} from "../host-interface.ts";
import { isToMain, type ToLink, type ToMain } from "../link-wire.ts";
import type { MainHost } from "./host.ts";
import { type LinkInterface, Refusal, type Router, type Sender } from "./router.ts";

/** What the client needs of Electron's `UtilityProcess`. */
export interface LinkProcess {
  postMessage(message: ToLink): void;
  on(event: "message", listener: (message: unknown) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  on(event: "error", listener: () => void): unknown;
  kill(): boolean;
}

export interface LinkClient {
  /** What the router forwards the link's requests to. */
  readonly link: LinkInterface;
  /** The machine woke: the link dials at once. */
  networkUp(): void;
  /** Ends the link for good: it is asked to stop, and killed when it does not within 5 s. */
  stop(): Promise<void>;
  /**
   * Resolves once the last process forked has ended, which comes after `stop` has returned: until then it may still write. The
   * phone's context tells no exit after a kill, so nothing there waits for this.
   */
  exited(): Promise<void>;
}

const FIRST_DELAY = 1000;
const LONGEST_DELAY = 30_000;
/** The link is not forked again once it ended this many times within `WINDOW`. */
const MOST_EXITS = 5;
const WINDOW = 60_000;
const STOP_PATIENCE = 5000;

export const STOPPED_ADVICE =
  "Pardner's link stopped 5 times within a minute. Retry, or quit Pardner and open it again.";

const NOT_READY = { refused: "notReady" } as const;
const ENDED = { is: "ended" } as const;
/** For a request none of whose answers can say that no link read it: it is refused, and its page says it failed. */
export const REFUSED = Symbol("refused");

/** The answer to each request while no link can give one. */
export const DOWN: { readonly [C in LinkChannel]: Results[C] | typeof REFUSED } = {
  "pairing:set-up": NOT_READY,
  "pairing:retype-secret": NOT_READY,
  "pairing:cancel": {
    is: "failed",
    why: "Pardner could not cancel: its link is not running. Retry, or quit Pardner and open it again.",
  },
  "pairing:pair-again": false,
  "pairing:retry": false,
  "pairing:join": NOT_READY,
  "pairing:recover": NOT_READY,
  // `null` would say that the text is no join code.
  "pairing:read-code": REFUSED,
  "pairing:answer-devices": false,
  "pairing:answer-new-key": NOT_READY,
  "pairing:another-key": undefined,
  "pairing:quit-recovery": false,
  "pairing:recovery-done": undefined,
  "pairing:earlier-key": undefined,
  "pairing:give-up": undefined,
  "pairing:change-relay": NOT_READY,
  "pairing:sheet-answer": undefined,
  "pairing:key-answer": undefined,
  "pairing:recovery-key": null,
  "devices:inspect": { is: "refused", refusal: { is: "not-ready" } },
  "devices:confirm-add": { refused: { is: "not-ready" } },
  "devices:confirm-removal": { refused: "not-ready" },
  "devices:handoff": null,
  "push:register": undefined,
  "push:leave": "left",
  "push:read": [],
  "bots:set-note": "not-ready",
  "bots:set-card": "not-ready",
  "bots:card-settled": "not-ready",
  "channels:create": ENDED,
  "channels:alone": false,
  "channels:own-alone-named": [],
  "channels:set-name": ENDED,
  "channels:person-name-fits": false,
  "channels:send": ENDED,
  "channels:delete-messages": ENDED,
  "channels:delete": ENDED,
  "channels:acknowledge": undefined,
  "profile:set": ENDED,
  "sections:arrange": ENDED,
  "files:fetch": ENDED,
  "link:sync": undefined,
  "history:page": ENDED,
  "history:floor": null,
  "history:drop": undefined,
  "search:candidates": ENDED,
  "search:open": ENDED,
  "search:stop": undefined,
};

interface Pending {
  channel: LinkChannel;
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/**
 * Forks the link and gives it `init`; call it once the app is ready. A phase is published with `restart` when it is a `starting` that is the
 * link's process coming back, which ends no pairing: the client's own after a process ended (or that `pairing:retry` forks), and the first
 * `starting` a process it forked again tells before any other phase (a replay of the same restart). `startingKeeps` says so of every
 * `starting`.
 */
export function createLinkClient(deps: {
  fork(): LinkProcess;
  /** The shell's clock and timer (`MainHost`): the desktop's are `desktop/link-node/`'s. */
  monotonic: MainHost["monotonic"];
  timer: MainHost["timer"];
  init: Omit<Extract<ToLink, { is: "init" }>, "is">;
  /**
   * No `starting` ends a pairing for the app's drafts: the phone's leave when the pairing ends and at nothing else (design M7,
   * M10), and its cold start and `pairing:retry` pass through `starting`.
   */
  startingKeeps?: boolean;
  /** A process was forked in place of one that ended, and has its `init`: what a link is told once goes to it again. */
  forkedAgain?(): void;
  router: Pick<Router, "deliver" | "deliverTo"> & {
    publishPhase(phase: Phase, restart?: boolean): void;
  };
}): LinkClient {
  const { router } = deps;
  const pending = new Map<number, Pending>();
  let calls = 0;
  let child: LinkProcess | undefined;
  /** Resolved by the exit of the last process forked. */
  let gone = Promise.resolve();
  let exits: number[] = [];
  let delay = FIRST_DELAY;
  /** Cancels the fork that waits. */
  let restart: (() => void) | undefined;
  let stopping: Promise<void> | undefined;
  let patience: (() => void) | undefined;
  let stopped: (() => void) | undefined;
  // A process ended or was forked by a retry, and no phase other than `starting` has been told.
  let returning = false;

  function down(channel: LinkChannel): unknown {
    const answer = DOWN[channel];
    if (answer !== REFUSED) return answer;
    return Promise.reject(new Refusal(channel, "the link is not running"));
  }

  function answerDown(): void {
    for (const { channel, resolve } of pending.values()) resolve(down(channel));
    pending.clear();
  }

  /** The stop is done: nothing more of the process is heard. */
  function over(): void {
    child = undefined;
    patience?.();
    answerDown();
    stopped?.();
  }

  function fork(): void {
    const next = deps.fork();
    child = next;
    next.on("message", (message) => {
      if (child === next) hear(next, message);
    });
    // One listener: the phone's process keeps the last one alone.
    gone = new Promise((resolve) => {
      next.on("exit", () => {
        resolve();
        if (child === next) ended();
      });
    });
    // An `error` nothing listens to is thrown in the main process; the `exit` that follows it is what counts.
    next.on("error", () => {});
    next.postMessage({ is: "init", ...deps.init });
    if (returning) deps.forkedAgain?.();
  }

  function hear(from: LinkProcess, message: unknown): void {
    if (!isToMain(message)) return;
    if (message.is === "event") tell(message);
    else if (message.is === "stopped") {
      if (!stopping) return;
      from.kill();
      over();
    } else if (message.is === "result" || message.is === "fault") {
      const call = pending.get(message.id);
      if (!call) return;
      pending.delete(message.id);
      if (message.is === "result") call.resolve(message.value);
      else call.reject(new Refusal(call.channel, message.why));
    }
  }

  function tell({ event, payload, to }: Extract<ToMain, { is: "event" }>): void {
    // The payload's type is the event's, which the wire does not hold.
    if (event === "link:phase") {
      // The router reads `is` to pick the gate: a payload without it would throw here.
      if (typeof (payload as Partial<Phase> | null)?.is === "string") {
        const phase = payload as Phase;
        router.publishPhase(
          phase,
          phase.is === "starting" && (returning || deps.startingKeeps === true),
        );
        if (phase.is !== "starting") returning = false;
      }
    } else if (to === undefined) router.deliver(event, payload as never);
    else router.deliverTo(to, event, payload as never);
  }

  function ended(): void {
    if (stopping) {
      over();
      return;
    }
    child = undefined;
    answerDown();
    returning = true;
    router.publishPhase({ is: "starting" }, true);
    router.deliver("link:light", "reconnecting");
    const now = deps.monotonic();
    exits = [...exits.filter((at) => now - at <= WINDOW), now];
    if (exits.length === 1) delay = FIRST_DELAY;
    if (exits.length >= MOST_EXITS) {
      router.publishPhase(failedPhase(STOPPED_ADVICE));
      return;
    }
    restart = deps.timer(delay, fork);
    delay = Math.min(2 * delay, LONGEST_DELAY);
  }

  /** `pairing:retry` while no process runs: the link cannot answer it, so a new one is forked now, with a new count. */
  function retry(): boolean {
    restart?.();
    exits = [];
    returning = true;
    router.publishPhase({ is: "starting" }, true);
    fork();
    return true;
  }

  function call(channel: LinkChannel, from: Sender, argument: unknown): unknown {
    if (stopping) return down(channel);
    const link = child;
    if (!link) return channel === "pairing:retry" ? retry() : down(channel);
    const id = ++calls;
    return new Promise((resolve, reject) => {
      pending.set(id, { channel, resolve, reject });
      link.postMessage({ is: "call", id, channel, window: from.id, argument });
    });
  }

  fork();
  return {
    link: Object.fromEntries(
      (Object.keys(DOWN) as LinkChannel[]).map((channel) => [
        REQUESTS[channel].as,
        (from: Sender, argument: unknown) => call(channel, from, argument),
      ]),
    ) as unknown as LinkInterface,
    networkUp() {
      if (!stopping) child?.postMessage({ is: "network-up" });
    },
    stop() {
      stopping ??= new Promise((resolve) => {
        stopped = resolve;
        restart?.();
        const link = child;
        if (!link) return over();
        patience = deps.timer(STOP_PATIENCE, () => {
          link.kill();
          over();
        });
        link.postMessage({ is: "stop" });
      });
      return stopping;
    },
    exited: () => gone,
  };
}
