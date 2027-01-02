/**
 * The menu panel page's stores (`engine.ts`) over a host whose events the test tells: what is not drawing and not the notifier's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Prefs } from "../../../app/host-interface.ts";
import { DEFAULT_PREFS } from "../../../app/main/prefs-store.ts";
import { startPanel } from "../../../app/pages/menu-panel/engine.ts";
import { until } from "../../support/settle.ts";
import { tick } from "../../support/tick.ts";
import { BOT_ID, bash, Deck, ONE } from "../requests/deck.ts";
import { arrangement, arrived, devices } from "../window/shell.ts";
import { ChecksDeck, pull, repository } from "./checks-deck.ts";

const PREFS: Prefs = DEFAULT_PREFS;

/**
 * A host that keeps the listeners of its `on...` events, and of each `panelState`, `tellPerson`, `arrange` and
 * `showNotification` what was asked. It answers `prefs` with `own`, or never when `own` is null, and every other request with
 * nothing.
 */
function host(own: Partial<Prefs> | null = {}) {
  const heard = new Map<string, (value: unknown) => void>();
  const states: { face: string; waiting: number; notifications?: boolean }[] = [];
  const persons: { name?: string; picture?: Uint8Array }[] = [];
  const acts: unknown[] = [];
  const notes: { title: string }[] = [];
  const stand = new Proxy(
    {},
    {
      get: (_, name: string) =>
        name.startsWith("on")
          ? (listener: (value: unknown) => void) => {
              heard.set(name, listener);
              return () => {};
            }
          : (argument: unknown) => {
              if (name === "prefs")
                return own ? Promise.resolve({ ...PREFS, ...own }) : new Promise(() => {});
              if (name === "deliveredNotifications") return Promise.resolve([]);
              if (name === "panelState") states.push(argument as (typeof states)[number]);
              if (name === "arrange") acts.push(argument);
              if (name === "showNotification") notes.push(argument as (typeof notes)[number]);
              if (name === "tellPerson") persons.push(argument as (typeof persons)[number]);
              return Promise.resolve(undefined);
            },
    },
  );
  return {
    host: stand as never,
    states,
    acts,
    notes,
    persons,
    tell: (name: string, value: unknown) => heard.get(name)?.(value),
  };
}

/** The relay's start set, empty: what comes next is live. */
function startSet(tell: ReturnType<typeof host>["tell"]): void {
  tell("onReading", { is: "loaded", value: { heads: new Map(), passed: new Map() } });
  tell("onReading", { is: "settled" });
}

// Advisory vvg6, F35: the panel's link store tells its listeners as the reading store does.
test("a listener of the panel's link store that throws keeps the others from hearing the change", () => {
  const { host: stand, tell } = host();
  const panel = startPanel(stand);
  panel.link.subscribe(() => {
    throw new Error("a broken listener");
  });
  const heard: (string | undefined)[] = [];
  panel.link.subscribe(() => heard.push(panel.link.get().gate));
  assert.throws(() => tell("onGate", "paired"), /a broken listener/);
  assert.deepEqual(heard, ["paired"]);
  assert.equal(panel.link.get().gate, "paired", "the state is kept");
});

test("the icon works while a session's bot is there, runs while it is queued or its bot is away, and waits over both", async () => {
  const { host: stand, states, tell } = host();
  startPanel(stand);
  const face = () => states.at(-1)?.face;
  const becomes = (what: string, expected: string) => until(what, () => face() === expected);
  const deck = new Deck();
  let told = 0;
  const deliver = () => {
    tell("onReading", { is: "delivered", views: deck.views.slice(told) });
    told = deck.views.length;
  };

  tell("onGate", "paired");
  tell("onLight", "connected");
  tell("onDevices", devices());
  tell("onReading", arrived);
  await becomes("idle with nothing", "idle");

  const root = deck.prompt("write the docs", ONE, 0);
  deliver();
  await becomes("a queued prompt runs", "running");

  deck.start(root, ONE, 1);
  deliver();
  await becomes("a started turn works", "working");

  // The presence reaches the icon as it reaches the panel's rows: no message says anything of it.
  tell("onPresent", []);
  await becomes("its bot away", "running");
  tell("onPresent", [BOT_ID]);
  await becomes("its bot back", "working");

  deck.waiting("fix the build", bash("ls"), ONE, 2, 5);
  deliver();
  await becomes("a request wins over work", "waiting");
  assert.equal(states.at(-1)?.waiting, 1);
});

// Push design 6: the toggles every device shares, which this Mac writes while it holds one off and follows otherwise.
test("the panel writes what this Mac holds off and the shared field does not, once it is current, and never what it holds on", async () => {
  const { host: stand, acts, tell } = host({ notifyDone: false });
  startPanel(stand);
  await tick();
  tell("onReading", arrangement([], { current: false }));
  assert.deepEqual(acts, [], "nothing can be written before the reading is at rest");
  tell("onReading", arrangement([]));
  assert.deepEqual(acts, [{ act: { is: "notify", done: false, onlyAbsent: true } }]);
  tell("onReading", arrived);
  assert.equal(acts.length, 1, "asked once for one reading of the field");
  tell("onReading", arrangement([], { notify: { done: false } }));
  assert.equal(acts.length, 1, "read back");
  tell("onReading", arrangement([], { notify: { done: true } }));
  assert.equal(acts.length, 1, "another Mac turned it on: left as it is");
  tell("onPrefs", { ...PREFS, notifyDone: false, notifications: false });
  assert.deepEqual(acts.at(-1), { act: { is: "notify", on: false, onlyAbsent: true } });
  // One toggle of the two is read back: the other, which the field still lacks, is written again.
  tell("onReading", arrangement([], { notify: { on: false } }));
  assert.deepEqual(acts.at(-1), { act: { is: "notify", done: false, onlyAbsent: true } });
  // Another device's later sidebar holds neither toggle: both are written again.
  tell("onReading", arrangement([]));
  assert.deepEqual(acts.at(-1), {
    act: { is: "notify", on: false, done: false, onlyAbsent: true },
  });
});

test("the panel writes nothing while every toggle is on, nor before the settings of this Mac are heard", async () => {
  for (const own of [{}, null]) {
    const { host: stand, acts, states, tell } = host(own);
    startPanel(stand);
    await tick();
    tell("onGate", "paired");
    tell("onReading", arrangement([]));
    assert.deepEqual(acts, [], JSON.stringify(own));
    assert.equal(states.at(-1)?.notifications, own ? true : undefined, "unknown is not said");
  }
});

test("the panel raises by the shared field over this Mac's own settings, by its own while a tree waits for its key, and tells the master switch", async () => {
  const { host: stand, notes, states, tell } = host({ notifyWaiting: false });
  const panel = startPanel(stand);
  await tick();
  tell("onGate", "paired");
  startSet(tell);
  const deck = new Deck();
  let told = 0;
  let asked = 0;
  /** A new request, delivered; whether a notification was asked for it. */
  const raises = async () => {
    const before = notes.length;
    deck.waiting(`fix the build ${asked}`, bash("ls"), ONE, 2 + 3 * asked, 5 + 3 * asked);
    asked++;
    const event = { is: "delivered", views: deck.views.slice(told) };
    told = deck.views.length;
    // A delivery of prompts is folded once their answers' names are made.
    const folded = new Promise<void>((resolve) => {
      const stop = panel.reading.onValue((heard) => {
        if (heard !== (event as unknown)) return;
        stop();
        resolve();
      });
    });
    tell("onReading", event);
    await folded;
    return notes.length > before;
  };
  assert.equal(await raises(), false, "nothing is read: its own settings");
  tell("onReading", arrangement([], { notify: { waiting: true } }));
  assert.equal(await raises(), true, "turned on from another Mac");
  tell("onReading", arrangement([], { notify: { waiting: true }, current: false, behind: true }));
  assert.equal(await raises(), false, "one waits for its key: its own settings");
  tell("onReading", arrangement([], { notify: { waiting: true }, current: false }));
  assert.equal(await raises(), true, "a catch-up after a reconnection keeps the last read");
  assert.equal(states.at(-1)?.notifications, true);
  tell("onReading", arrangement([], { notify: { on: false, waiting: true } }));
  assert.equal(await raises(), false, "the shared master switch");
  assert.equal(states.at(-1)?.notifications, false);
});

// The Mac alone notifies the end of checks, by a switch every device shares.
test("the panel tells the end of checks by the shared Checks done, under the shared Notifications switch", async () => {
  const { host: stand, acts, notes, tell } = host();
  const panel = startPanel(stand);
  await tick();
  tell("onGate", "paired");
  startSet(tell);
  const deck = new ChecksDeck();
  let told = 0;
  const deliver = async () => {
    const event = { is: "delivered", views: deck.views.slice(told) };
    told = deck.views.length;
    const folded = new Promise<void>((resolve) => {
      const stop = panel.reading.onValue((heard) => {
        if (heard !== (event as unknown)) return;
        stop();
        resolve();
      });
    });
    tell("onReading", event);
    await folded;
  };
  const root = deck.ended("publish", ONE, 0, 5);
  let seconds = 10;
  /** A new head whose checks run and then pass; whether a notification was asked for it. */
  const ends = async (head: string) => {
    const before = notes.length;
    for (const standing of ["pending", "passed"] as const) {
      deck.work(root, ++seconds, [repository([pull(42, head, standing)])]);
      await deliver();
    }
    return notes.length > before;
  };
  assert.equal(await ends("a1"), true);
  tell("onReading", arrangement([], { notify: { checks: false } }));
  assert.equal(await ends("b2"), false, "turned off from another Mac");
  tell("onPrefs", { ...PREFS, notifyChecks: false });
  tell("onReading", arrangement([], { notify: { checks: true } }));
  assert.equal(await ends("b3"), true, "the shared toggle over this Mac's own");
  tell("onReading", arrangement([]));
  assert.equal(await ends("b4"), false, "this Mac's own while the field holds none");
  assert.deepEqual(acts.at(-1), { act: { is: "notify", checks: false, onlyAbsent: true } });
  tell("onPrefs", PREFS);
  assert.equal(await ends("c3"), true);
  tell("onReading", arrangement([], { notify: { on: false } }));
  assert.equal(await ends("d4"), false, "the shared master switch");
  tell("onPrefs", { ...PREFS, notifications: false });
  tell("onReading", arrangement([], { notify: { on: true } }));
  assert.equal(await ends("e5"), true, "turned on from another Mac");
});

test("the panel tells the person's name and picture when they change while paired, and again after a pairing that ended", () => {
  const { host: stand, persons, tell } = host();
  startPanel(stand);
  const picture = new Uint8Array([1, 2, 3]);
  const person = (name: string | null, icon: Uint8Array | null) =>
    tell("onReading", {
      is: "names",
      value: { names: [{ row: "person", target: new Uint8Array(32), name, icon }] },
    });

  person("Sam", null);
  assert.deepEqual(persons, [], "no gate yet");
  tell("onGate", "paired");
  assert.deepEqual(persons, [{ name: "Sam" }], "what was read before the gate is told at it");
  person("Sam", null);
  tell("onLight", "connected");
  assert.equal(persons.length, 1, "nothing of theirs changed");
  person("Sam", picture);
  assert.deepEqual(persons.at(-1), { name: "Sam", picture });
  // The same bytes in a new array are the same picture.
  person("Sam", picture.slice());
  assert.equal(persons.length, 2);

  // A new connection reads from the start: the reading that holds no name yet says nothing of the person.
  tell("onReading", { is: "reset" });
  assert.equal(persons.length, 2);
  person("Sam", picture);
  assert.equal(persons.length, 2, "read again as it was");
  // Their name and picture gone from the same reading is a change.
  person(null, null);
  assert.deepEqual(persons.at(-1), {});

  // A pairing that ends: the main process deletes what it kept, so the same name is told again.
  person("Sam", null);
  assert.deepEqual(persons.at(-1), { name: "Sam" });
  tell("onGate", "not-ready");
  tell("onReading", { is: "reset" });
  person("Ada", null);
  assert.equal(persons.length, 4, "nothing is told while not paired");
  tell("onGate", "paired");
  assert.deepEqual(persons.at(-1), { name: "Ada" });
  tell("onGate", "not-ready");
  tell("onGate", "paired");
  assert.equal(persons.length, 6, "told again: the file may be gone");
});

test("a person paired with no name read is not told as one with none", () => {
  const { host: stand, persons, tell } = host();
  startPanel(stand);
  tell("onGate", "paired");
  tell("onReading", { is: "reset" });
  tell("onLight", "connected");
  assert.deepEqual(persons, [], "the name kept from an earlier run stands until one is read");
});
