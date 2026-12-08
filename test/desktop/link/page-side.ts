/**
 * The page's side of the link, for the end-to-end tests (P1 design 8): `RECORD` keeps in the page
 * what it hears through `window.host`, with bytes as hex, and this file reads it and calls the host.
 * `evaluate` runs an expression in the app's main window, whatever drives it: a test run of the app
 * (`app-driver.ts`) or the packed app's debugging port (`packed-link.window.ts`).
 */
import assert from "node:assert/strict";
import { literal } from "../window/page-driver.ts";
import { waitFor } from "../window/wait.ts";

export type Evaluate = <T = unknown>(expression: string) => Promise<T>;

/** Listens to the link's events in the page: `window.heard`, in the order they came. */
export const RECORD = `(() => {
  window.plain = (v) =>
    v instanceof Uint8Array ? Array.from(v, (b) => b.toString(16).padStart(2, "0")).join("")
    : v instanceof Map ? plain(Object.fromEntries(v))
    : v instanceof Set ? plain([...v])
    : Array.isArray(v) ? v.map(plain)
    : v !== null && typeof v === "object"
      ? Object.fromEntries(Object.entries(v).map(([key, inner]) => [key, plain(inner)]))
      : v;
  window.heard = [];
  for (const [event, method] of Object.entries({ phase: "onPhase", light: "onLight",
    relay: "onRelay", devices: "onDevices", channels: "onChannels", reading: "onReading" }))
    host[method]((value) => heard.push({ event, value: plain(value) }));
  return true;
})()`;

/** One event as the page heard it; `value` is the payload of the contract, its bytes in hex. */
export interface Heard {
  event: "phase" | "light" | "relay" | "devices" | "channels" | "reading";
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the payload of the event it asked for
  value: any;
}

export type Match = (heard: Heard) => boolean;
export const phase =
  (is: string): Match =>
  (h) =>
    h.event === "phase" && h.value.is === is;
export const light =
  (...words: string[]): Match =>
  (h) =>
    h.event === "light" && words.includes(h.value);
export const reading =
  (is: string): Match =>
  (h) =>
    h.event === "reading" && h.value.is === is;
/** A view of kind `kind`, among those a `delivered` reading carries, that `holds` accepts. */
export const view =
  // biome-ignore lint/suspicious/noExplicitAny: the views are the protocol's, carried whole
    (kind: string, holds: (view: any) => boolean = () => true): Match =>
    (h) =>
      h.event === "reading" &&
      h.value.is === "delivered" &&
      h.value.views.some((v: { do: string }) => v.do === kind && holds(v));

export function pageSide(evaluate: Evaluate) {
  const heard: Heard[] = [];
  const pull = async () => {
    heard.push(...(await evaluate<Heard[]>(`window.heard.slice(${heard.length})`)));
  };

  /** The index of the first event from `from` on that `match` accepts, waited for. */
  async function until(what: string, match: Match, from = 0, ms = 30_000): Promise<number> {
    try {
      await waitFor(
        what,
        async () => {
          await pull();
          return heard.slice(from).some(match);
        },
        ms,
      );
    } catch (error) {
      const last = JSON.stringify(heard.slice(-6)).slice(-2000);
      throw new Error(`${(error as Error).message}; the page last heard ${last}`);
    }
    return from + heard.slice(from).findIndex(match);
  }

  /** Where the next event will be: what comes after an act is looked for from here. */
  async function mark(): Promise<number> {
    await pull();
    return heard.length;
  }

  /** Calls `host.<method>` with `argument` and gives its answer, bytes in hex. */
  const call = <T = unknown>(method: string, argument?: unknown) =>
    evaluate<T>(
      `host.${method}(${argument === undefined ? "" : literal(argument)}).then((v) => plain(v))`,
    );

  /** Asks again while the link answers that it is not ready to: until it has read what it needs. */
  async function answered<T extends { is: string }>(wanted: string, ask: () => Promise<T>) {
    let answer: T | undefined;
    try {
      await waitFor(
        `the answer \`${wanted}\``,
        async () => {
          answer = await ask();
          return answer.is === wanted;
        },
        20_000,
      );
    } catch (error) {
      throw new Error(`${(error as Error).message}; the last one was ${JSON.stringify(answer)}`);
    }
    return answer as T;
  }

  /** The link answers a call once it has launched. */
  const launched = () => call("sync");

  /**
   * A first device's setup as the sheet's page makes it: the form, the recovery key read and the
   * sheet confirmed. Gives the key shown, in hex; the phase that follows is the caller's to wait for.
   */
  async function setUp(form: {
    address: string;
    relayKey: string;
    secret: string;
    name?: string;
  }): Promise<string> {
    await launched();
    const from = await mark();
    // One expression, whose value is not the form's answer: that comes once the sheet is answered.
    await evaluate(`(window.setting = host.setUp(${literal(form)}), 0)`);
    await until("the recovery key's sheet", phase("sheet"), from);
    const key = await call<string>("recoveryKey");
    assert.match(key, /^[0-9a-f]{64}$/, "the sheet shows a key of 32 bytes");
    await call("sheetAnswer", { confirmed: true });
    assert.deepEqual(await evaluate("window.setting"), {}, "the form was taken");
    return key;
  }

  return { evaluate, heard, until, mark, call, answered, launched, setUp };
}

export type PageSide = ReturnType<typeof pageSide>;
