/**
 * `window.host` is built from the contract (`app/window-host.ts`, #696): for each window kind a method for each request it may
 * send and each event it hears, and no other; each request on its own channel, each listener given the payload alone. The Mac's
 * preload is run here as it ships, its one bundled file, over a stand-in for Electron; the iPhone's carrier has its own test
 * (`phone-bridge.test.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import {
  type Channel,
  EVENT_METHODS,
  type Events,
  REQUESTS,
  WINDOWS,
} from "../../app/host-interface.ts";
import { type Carrier, windowHost } from "../../app/window-host.ts";
import { builtChunks, PRELOAD_CONFIG } from "./built-chunks.ts";
import { hostNames, KINDS } from "./fake-host.ts";

type Methods = Record<string, (...args: unknown[]) => unknown>;

/** A carrier that notes what it is asked, and answers each removal with something of its own, as `ipcRenderer.off` does. */
function carrier() {
  const requests: [Channel, readonly unknown[]][] = [];
  const listening: { event: keyof Events; heard: (payload: unknown) => void }[] = [];
  const made: Carrier = {
    request: (channel, args) => {
      requests.push([channel, args]);
      return Promise.resolve(`answer of ${channel}`);
    },
    listen: (event, heard) => {
      const own = { event, heard };
      listening.push(own);
      return () => {
        listening.splice(listening.indexOf(own), 1);
        return made;
      };
    },
  };
  return { requests, listening, made };
}

test("window.host of each kind has a method for each message of its lists and no other", () => {
  for (const kind of KINDS)
    assert.deepEqual(
      Object.keys(windowHost(kind, carrier().made)).sort(),
      hostNames(kind).sort(),
      kind,
    );
});

test("each request goes out on its own channel, with its first argument alone or none, and answers the carrier's answer", async () => {
  for (const kind of KINDS) {
    const { requests, made } = carrier();
    const host = windowHost(kind, made) as unknown as Methods;
    for (const channel of WINDOWS[kind].may as readonly Channel[]) {
      const { as, arg } = REQUESTS[channel];
      assert.equal(await host[as]?.("first", "second"), `answer of ${channel}`, `${kind} ${as}`);
      assert.deepEqual(
        requests.at(-1),
        [channel, arg === null ? [] : ["first"]],
        `${kind} ${channel}`,
      );
      await host[as]?.();
      assert.deepEqual(
        requests.at(-1),
        [channel, arg === null ? [] : [undefined]],
        `${kind} ${channel}`,
      );
    }
  }
});

test("each listener is carried for its own event, and stopping it answers nothing", () => {
  for (const kind of KINDS) {
    const { listening, made } = carrier();
    const host = windowHost(kind, made) as unknown as Methods;
    for (const event of WINDOWS[kind].hears as readonly (keyof Events)[]) {
      const heard: unknown[][] = [];
      const stop = host[EVENT_METHODS[event]]?.((...all: unknown[]) =>
        heard.push(all),
      ) as () => void;
      assert.equal(listening.at(-1)?.event, event, `${kind} ${event}`);
      // Whatever else a carrier passes, as an event that names a frame, stays out of the page's reach.
      (listening.at(-1)?.heard as ((...all: unknown[]) => void) | undefined)?.("payload", "more");
      assert.deepEqual(heard, [["payload"]], `${kind} ${event}`);
      assert.equal(stop(), undefined, `${kind} ${event}`);
      assert.deepEqual(listening, [], `${kind} ${event}`);
    }
  }
});

test("one function heard twice is two registrations, also in a carrier that keeps what it gets in a set", () => {
  const set = new Set<(payload: unknown) => void>();
  const host = windowHost("main", {
    request: () => Promise.resolve(),
    listen: (_event, heard) => {
      set.add(heard);
      return () => void set.delete(heard);
    },
  }) as unknown as Methods;
  const heard: unknown[] = [];
  const listener = (payload: unknown) => heard.push(payload);
  const say = () => {
    for (const each of set) each("payload");
  };
  const stop = host.onPrefs?.(listener) as () => void;
  host.onPrefs?.(listener);
  say();
  assert.deepEqual(heard, ["payload", "payload"]);
  stop();
  say();
  assert.deepEqual(heard, ["payload", "payload", "payload"]);
});

/** The preload as it ships: the one file its build makes, held in memory. */
let bundled: Promise<string> | undefined;
function preload(): Promise<string> {
  bundled ??= builtChunks({ configFile: PRELOAD_CONFIG }).then((chunks) => {
    assert.equal(chunks.length, 1);
    return chunks[0]?.code as string;
  });
  return bundled;
}

/** Runs the preload in a document of `origin`: what it exposes, and what it asks of `ipcRenderer`. */
async function inDocument(origin: string) {
  const exposed: [string, Methods][] = [];
  const invoked: unknown[][] = [];
  const listening = new Map<string, Set<(event: unknown, payload: unknown) => void>>();
  const ipcRenderer = {
    invoke: (...sent: unknown[]) => {
      invoked.push(sent);
      return Promise.resolve();
    },
    on: (channel: string, listener: (event: unknown, payload: unknown) => void) => {
      listening.set(channel, (listening.get(channel) ?? new Set()).add(listener));
      return ipcRenderer;
    },
    off: (channel: string, listener: (event: unknown, payload: unknown) => void) => {
      listening.get(channel)?.delete(listener);
      return ipcRenderer;
    },
  };
  const contextBridge = {
    exposeInMainWorld: (name: string, api: Methods) => exposed.push([name, api]),
  };
  runInNewContext(await preload(), {
    location: { origin },
    require: (name: string) => {
      assert.equal(name, "electron");
      return { contextBridge, ipcRenderer };
    },
  });
  return { exposed, invoked, listening };
}

test("the preload exposes one object, `host`, with the names of the kind its document's origin serves", async () => {
  for (const kind of KINDS) {
    const { exposed } = await inDocument(WINDOWS[kind].origin);
    assert.deepEqual(
      exposed.map(([name, api]) => [name, Object.keys(api).sort()]),
      [["host", hostNames(kind).sort()]],
      kind,
    );
  }
});

test("the preload exposes nothing to a document of no kind's origin", async () => {
  // `null` is the origin of `about:blank` and of a `data:` address.
  for (const origin of ["null", "", "app://nowhere", "app://main.example", "app://mai", "file://"])
    assert.deepEqual((await inDocument(origin)).exposed, [], origin);
});

test("the Mac's carrier invokes the channel, and gives each listener the payload alone until it alone stops", async () => {
  const { exposed, invoked, listening } = await inDocument(WINDOWS.main.origin);
  const host = exposed[0]?.[1] as Methods;
  await host.appInfo?.("unasked");
  await host.enterText?.("first", "second");
  assert.deepEqual(invoked, [["app:info"], ["pairing:enter", "first"]]);

  const heard: unknown[][] = [];
  const listener = (...all: unknown[]) => heard.push(all);
  const stop = host.onPrefs?.(listener) as () => void;
  host.onPrefs?.(listener);
  const say = () => {
    for (const each of [...(listening.get("prefs:changed") ?? [])])
      each({ sender: "the frame" }, "payload");
  };
  say();
  assert.deepEqual(heard, [["payload"], ["payload"]], "two registrations of one function");
  // Electron's `off` answers the `ipcRenderer` itself: none of it reaches the page.
  assert.equal(stop(), undefined);
  stop();
  say();
  assert.deepEqual(heard, [["payload"], ["payload"], ["payload"]]);
});
