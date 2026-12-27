/**
 * The menu panel page's stores (`engine.ts`) over a host whose events the test tells: what is not drawing and not the notifier's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { startPanel } from "../../../app/pages/menu-panel/engine.ts";
import { until } from "../../support/settle.ts";
import { BOT_ID, bash, Deck, ONE } from "../requests/deck.ts";
import { arrived, devices } from "../window/shell.ts";

/** A host that keeps the listeners of its `on...` events, and what each `panelState` and `tellPerson` told; it answers every request with nothing. */
function host() {
  const heard = new Map<string, (value: unknown) => void>();
  const states: { face: string; waiting: number }[] = [];
  const persons: { name?: string; picture?: Uint8Array }[] = [];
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
              if (name === "panelState") states.push(argument as (typeof states)[number]);
              if (name === "tellPerson") persons.push(argument as (typeof persons)[number]);
              return Promise.resolve(undefined);
            },
    },
  );
  return {
    host: stand as never,
    states,
    persons,
    tell: (name: string, value: unknown) => heard.get(name)?.(value),
  };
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

test("the panel tells the person's name and picture when they change while paired, and again after a pairing that ended", () => {
  const { host: stand, persons, tell } = host();
  startPanel(stand);
  const picture = new Uint8Array([1, 2, 3]);
  const person = (name: string | null, icon: Uint8Array | null) =>
    tell("onReading", {
      is: "names",
      value: { names: [{ kind: 15, target: new Uint8Array(32), name, icon }] },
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
