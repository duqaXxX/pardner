/**
 * The pairing model on a link and a host of the test's own: the link's state is set as the shell's store would say it, and each call of the
 * host waits for the test to answer it, so that an answer can be made to arrive after the phase has moved.
 */

import assert from "node:assert/strict";
import type { Device } from "../../../app/host-interface.ts";
import { type Phase, REQUESTS } from "../../../app/host-interface.ts";
import { createPairing, type PairingHost } from "../../../app/pages/pairing/model/pairing.ts";
import {
  type Block,
  type Button,
  type Screen,
  screenOf,
} from "../../../app/pages/pairing/model/screen.ts";

export type Link = Parameters<typeof createPairing>[1] extends { get(): infer L } ? L : never;

export const RELAY = { address: "relay.example:8443", key: "04".padEnd(130, "a") };

/** The request each method of the host is: the argument a call gives must be one the contract takes. */
const SHAPES = new Map(
  Object.values(REQUESTS).map((request) => [request.as as string, request.arg]),
);

interface Asked {
  method: keyof PairingHost;
  argument: unknown;
  answer(value: unknown): void;
  fail(): void;
  done: boolean;
}

/** Every promise callback queued so far has run. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

export function rig(phase: Phase = { is: "unpaired" }, link: Partial<Link> = {}, device?: Device) {
  let state = { light: "reconnecting", reachable: true, ...link, phase } as Link;
  const listeners = new Set<() => void>();
  const asked: Asked[] = [];
  const method =
    (name: keyof PairingHost) =>
    (argument?: unknown): Promise<never> =>
      new Promise((resolve, reject) => {
        const shape = SHAPES.get(name);
        assert.ok(shape === null || shape?.is(argument), `the contract refuses ${name}`);
        const one: Asked = {
          method: name,
          argument,
          done: false,
          answer: (value) => resolve(value as never),
          fail: () => reject(new Error("refused")),
        };
        asked.push(one);
      });
  const host = Object.fromEntries(
    (
      [
        "appInfo",
        "setUp",
        "join",
        "retypeSecret",
        "cancel",
        "pairAgain",
        "retry",
        "writeClipboard",
        "recover",
        "answerDevices",
        "answerNewKey",
        "anotherKey",
        "quitRecovery",
        "recoveryDone",
        "earlierKey",
        "giveUp",
        "scanCode",
        "readJoinCode",
        "shareText",
      ] as const
    ).map((name) => [name, method(name)]),
  ) as unknown as PairingHost;
  const store = {
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const model = createPairing(host, store, device);
  const unfollow = model.follow();
  const tell = (change: Partial<Link>) => {
    state = { ...state, ...change };
    for (const listener of [...listeners]) listener();
  };
  const oldest = (name: keyof PairingHost) => {
    const one = asked.find((call) => call.method === name && !call.done);
    if (!one) throw new Error(`${name} is not waiting for an answer`);
    one.done = true;
    return one;
  };
  return {
    model,
    unfollow,
    listeners,
    tell,
    to: (next: Phase) => tell({ phase: next }),
    screen: () => screenOf(model.get()),
    /** The arguments of each call of `name`, in order. */
    calls: (name: keyof PairingHost) =>
      asked.filter((call) => call.method === name).map((call) => call.argument),
    async answer(name: keyof PairingHost, value?: unknown) {
      oldest(name).answer(value);
      await settled();
    },
    async reject(name: keyof PairingHost) {
      oldest(name).fail();
      await settled();
    },
  };
}

export type Rig = ReturnType<typeof rig>;

const flat = (blocks: readonly Block[]): Block[] =>
  blocks.flatMap((block) =>
    block.is === "warning" || block.is === "card" ? [block, ...flat(block.blocks)] : [block],
  );

/** The screen's lines of text, whatever their tone. */
export const lines = (screen: Screen): string[] =>
  flat(screen.blocks).flatMap((block) => (block.is === "text" ? [block.text] : []));

export const buttons = (screen: Screen): Button[] =>
  flat(screen.blocks).flatMap((block) => (block.is === "buttons" ? block.buttons : []));

export const words = (screen: Screen): string[] => buttons(screen).map((button) => button.text);

export function field(screen: Screen, name: string) {
  const found = flat(screen.blocks).find((block) => block.is === "field" && block.name === name);
  if (found?.is !== "field") throw new Error(`no field ${name} on ${screen.is}`);
  return found;
}
