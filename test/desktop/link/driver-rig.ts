/**
 * What the driver's tests share: a device with its keys and store in a folder of its own, the log of
 * what a connection told and logged, a link that says what a test scripts, a spy on a real link and a
 * clock the test turns.
 */
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  type ConnectionHost,
  openLinkStore,
  RelayConnection,
  type RelayEvent,
  type RelayOptions,
} from "../../../app/link/connection.ts";
import type { LogWord } from "../../../app/link/log.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import {
  type AppEffect,
  type AppLink,
  appLink,
  RECEIVE,
  SIGN,
} from "../../../src/protocol/index.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import { testHost } from "../../support/link-host.ts";
import { tempDirSync } from "../../support/temp.ts";

export const fill = (n: number, length = 32): Bytes => new Uint8Array(length).fill(n);

/** A device: its platform holds the two keys under the app's names, and its link store a folder. */
export function device() {
  const platform = createNodePlatform();
  const signing = platform.makeKeyPair(SIGN, "sign");
  const receiving = platform.makeKeyPair(RECEIVE, "receive");
  assert.ok(signing.ok && receiving.ok);
  const folder = join(tempDirSync("pardner-test-driver-"), "link");
  return { platform, signing: signing.value, receiving: receiving.value, folder };
}
export type Device = ReturnType<typeof device>;

/** The link's store of `d` and the relay `pin`, as the controller opens it. */
export const storeOf = (d: Device, pin: Bytes, words: LogWord[] = []) =>
  openLinkStore(
    { ...testHost(), log: (word) => words.push(word) },
    d.folder,
    { signing: d.signing, receiving: d.receiving, relay: pin },
    () => {},
  );

const open: RelayConnection[] = [];
/** Stops what a test left running: its `finally`, or an `afterEach`. */
export const stopAll = () => Promise.all(open.splice(0).map((c) => c.stop()));

/** `host` is the relay's address here; the machine is the Mac's, with the members of `machine` in place. */
export type Connecting = Partial<Omit<RelayOptions, "endpoint" | "host">> & {
  port?: number;
  host?: string;
  pin?: Bytes;
  device?: Device;
  machine?: Partial<ConnectionHost>;
  /** Runs on each event, from inside the connection's own delivery of it. */
  heard?: (event: RelayEvent, connection: RelayConnection) => void;
};

/** A connection of a device, not started, with what it tells and logs. A port of 1 is one nothing listens on. */
export function connection(o: Connecting = {}) {
  const { port = 1, host = "127.0.0.1", pin = fill(4, 65), heard, device: d = device() } = o;
  const events: RelayEvent[] = [];
  const times: number[] = [];
  const words: LogWord[] = [];
  const store = o.store ?? storeOf(d, pin, words);
  const made: RelayConnection = new RelayConnection({
    platform: d.platform,
    keys: { signing: d.signing, receiving: d.receiving },
    person: fill(1),
    ...o,
    // No network watch of this machine: a change of its addresses would dial in the middle of a test.
    host: {
      ...testHost(),
      log: (word) => words.push(word),
      onNetworkUp: () => () => {},
      ...o.machine,
    },
    endpoint: { host, port, pin },
    store,
    on: (event) => {
      events.push(event);
      times.push(performance.now());
      heard?.(event, made);
    },
  });
  open.push(made);
  /** The index of the first event from `from` on that `matches`, once it comes. */
  const wait = async (matches: (e: RelayEvent) => boolean, from = 0, seconds = 60) => {
    await until(
      () => events.slice(from).some(matches),
      seconds,
      () => told(events),
    );
    return from + events.slice(from).findIndex(matches);
  };
  return { connection: made, events, times, words, store, device: d, wait };
}

const told = (events: RelayEvent[]) => `told: ${events.map((e) => e.do).join(", ")}`;

/** Waits for `holds`, with a bound and a message. */
export async function until(holds: () => boolean, seconds = 60, said = () => "") {
  for (const end = performance.now() + seconds * 1000; !holds(); await delay(5))
    assert.ok(performance.now() < end, `not within ${seconds} s. ${said()}`);
}

export const isDo =
  <D extends RelayEvent["do"]>(kind: D) =>
  (e: RelayEvent): boolean =>
    e.do === kind;
/** A delivered batch that holds a view of `kind`. */
export const delivered = (kind: string) => (e: RelayEvent) =>
  e.do === "delivered" && e.views.some((view) => view.do === kind);

export type Call = { name: string; args: unknown[]; result?: unknown };

/**
 * An `AppLink` that answers each call with what `script` gives for it (no effects unless told), and
 * records the calls in order: for the effects a test cannot bring a real link to make.
 */
export function scripted(script: Record<string, (...args: never[]) => unknown> = {}) {
  const calls: Call[] = [];
  const link = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: unknown[]) => {
          calls.push({ name, args });
          return script[name] ? (script[name] as (...a: unknown[]) => unknown)(...args) : [];
        },
    },
  ) as AppLink;
  return { calls, makeLink: () => link, names: () => calls.map((call) => call.name) };
}

/** A real link whose calls and answers a test reads. */
export function spied() {
  const calls: Call[] = [];
  const makeLink: NonNullable<RelayOptions["makeLink"]> = (platform, options) =>
    new Proxy(appLink(platform, options), {
      get: (target, name: string) => {
        const value = Reflect.get(target, name, target);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          const result = value.apply(target, args);
          calls.push({ name, args, result });
          return result;
        };
      },
    });
  /** Every effect of every call so far. */
  const effects = () =>
    calls.flatMap(({ result }) => (Array.isArray(result) ? (result as AppEffect[]) : []));
  return { calls, makeLink, effects };
}

/** A clock that stands still until `fire`, which jumps to the armed deadline, `early` ms before it on the first fire alone. */
export class TurnedClock implements Pick<ConnectionHost, "monotonic" | "timer"> {
  time = 0;
  armed: { due: number; fire: () => void } | undefined;
  arms = 0;
  #early: number;
  constructor(early = 0) {
    this.#early = early;
  }
  monotonic = () => this.time;
  timer = (ms: number, fire: () => void) => {
    const timer = { due: this.time + ms, fire };
    this.armed = timer;
    this.arms++;
    return () => {
      if (this.armed === timer) this.armed = undefined;
    };
  };
  fire() {
    const timer = this.armed;
    assert.ok(timer, "no timer is armed");
    this.armed = undefined;
    this.time = timer.due - this.#early;
    this.#early = 0;
    timer.fire();
  }
}

/** A TCP server that accepts and says nothing: a dial to it waits for the patience. */
export async function silent() {
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    socket.on("error", () => {});
    sockets.push(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  return {
    port: (server.address() as { port: number }).port,
    accepted: () => sockets.length,
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
