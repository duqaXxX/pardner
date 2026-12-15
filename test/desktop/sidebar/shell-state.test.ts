/**
 * The shell's stores of the host (plan 4): what listens before anything is drawn, and this Mac's folds and widths with one write at a
 * time, which an echo or another window's change never takes back.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ArgOf,
  EVENT_METHODS,
  type HostApi,
  type Prefs,
} from "../../../desktop/host-interface.ts";
import { startLayout, startShell } from "../../../desktop/pages/shell/state.ts";
import { PREFS } from "../window/shell.ts";
import { channel } from "./given.ts";

const turn = () => new Promise((resolve) => setImmediate(resolve));

/** A host of the settings whose writes the test ends by hand. */
function settings(stored: Prefs = PREFS) {
  const writes: { change: ArgOf<"prefs:set">; end(failed?: boolean): void }[] = [];
  let listener: (prefs: Prefs) => void = () => {};
  const themes: string[] = [];
  const layout = startLayout(
    {
      prefs: async () => stored,
      setPrefs: (change) =>
        new Promise((resolve, reject) => {
          writes.push({
            change,
            end: (failed) => (failed ? reject(new Error("not saved")) : resolve(undefined)),
          });
        }),
      onPrefs(heard) {
        listener = heard;
        return () => {};
      },
    },
    (prefs) => themes.push(prefs.appearance),
  );
  return { layout, writes, themes, hear: (prefs: Prefs) => listener(prefs) };
}

test("the folds and widths stored come in, and the appearance is shown", async () => {
  const { layout, themes } = settings({ ...PREFS, folded: ["a"], columns: { sidebar: 300 } });
  await turn();
  assert.deepEqual(layout.get(), { folded: ["a"], columns: { sidebar: 300 }, githubPanel: true });
  assert.deepEqual(themes, ["Light"]);
});

test("the GitHub panel's switch is off until it is read, and follows it also while this window writes", async () => {
  const { layout, writes, hear } = settings();
  assert.equal(layout.get().githubPanel, false, "no button for a moment before it is read");
  await turn();
  assert.equal(layout.get().githubPanel, true);
  layout.fold(["a"]);
  hear({ ...PREFS, githubPanel: false });
  assert.deepEqual(layout.get(), { folded: ["a"], columns: {}, githubPanel: false });
  assert.equal(writes.length, 0, "the write is on its way");
});

test("two folds made while the first write is in flight are both kept, written one at a time in order", async () => {
  const { layout, writes } = settings();
  await turn();
  layout.fold(["a"]);
  layout.fold(["a", "b"]);
  await turn();
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ folded: ["a"] }],
    "the second waits for the first",
  );
  writes[0]?.end();
  await turn();
  assert.deepEqual(writes[1]?.change, { folded: ["a", "b"] });
  assert.deepEqual(layout.get().folded, ["a", "b"]);
});

test("while a write is in flight, a change heard applies its appearance and leaves the page's folds and widths", async () => {
  const { layout, writes, themes, hear } = settings();
  await turn();
  layout.fold(["a"]);
  await turn();
  hear({ ...PREFS, appearance: "Dark", folded: [], columns: { sidebar: 222 } });
  assert.deepEqual(layout.get(), { folded: ["a"], columns: {}, githubPanel: true });
  assert.equal(themes.at(-1), "Dark");
  writes[0]?.end();
  await turn();
  hear({ ...PREFS, folded: ["c"], columns: { sidebar: 222 } });
  assert.deepEqual(
    layout.get(),
    { folded: ["c"], columns: { sidebar: 222 }, githubPanel: true },
    "and after it, all",
  );
});

test("a write that is refused does not stop the next, and leaves the page's choice", async () => {
  const { layout, writes } = settings();
  await turn();
  layout.fold(["a"]);
  layout.fold(["b"]);
  await turn();
  writes[0]?.end(true);
  await turn();
  assert.deepEqual(writes[1]?.change, { folded: ["b"] });
  assert.deepEqual(layout.get().folded, ["b"]);
});

test("a resize is written once, when it ends, as whole numbers; an end with no resize writes nothing", async () => {
  const { layout, writes, hear } = settings();
  await turn();
  layout.settle();
  layout.size((now) => ({ ...now, sidebar: 260.4 }));
  layout.size((now) => ({ ...now, sidebar: 270.6, panel: undefined }));
  hear({ ...PREFS, columns: { sidebar: 200 } });
  assert.equal(layout.get().columns.sidebar, 270.6, "a change heard during a drag moves nothing");
  assert.equal(writes.length, 0);
  layout.settle();
  layout.settle();
  await turn();
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ columns: { sidebar: 271 } }],
  );
});

test("every listener is there when the shell has started, and only then does it ask for the state", () => {
  const log: string[] = [];
  const host = new Proxy(
    {},
    {
      get: (_, method: string) =>
        method.startsWith("on")
          ? () => {
              log.push(method);
              return () => {};
            }
          : () => {
              log.push(method);
              return Promise.resolve(null);
            },
    },
  ) as HostApi;
  startShell(host, () => {});
  const listened = [
    "link:phase",
    "link:light",
    "link:relay",
    "link:devices",
    "link:channels",
    "link:reading",
    "window:content-changed",
    "prefs:changed",
  ] as const;
  const at = log.indexOf("sync");
  assert.ok(at >= 0, "link:sync is sent at the start");
  for (const event of listened)
    assert.ok(log.slice(0, at).includes(EVENT_METHODS[event]), `${event} is listened to first`);
});

const [ONE, TWO] = [channel(1), channel(2)] as [string, string];

test("the channel last on screen comes in with the settings, and is none for a file without it", async () => {
  const stored = settings({ ...PREFS, lastChannel: TWO });
  await turn();
  assert.equal(stored.layout.get().lastChannel, TWO);
  const none = settings();
  await turn();
  assert.equal("lastChannel" in none.layout.get(), false);
});

test("remember writes the channel through the queue, in order with the folds, and keeps what was written in the page", async () => {
  const { layout, writes } = settings({ ...PREFS, lastChannel: ONE });
  await turn();
  layout.fold(["a"]);
  layout.remember(TWO);
  assert.equal(layout.get().lastChannel, TWO, "in the page at once");
  await turn();
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ folded: ["a"] }],
    "the second waits for the first",
  );
  writes[0]?.end();
  await turn();
  assert.deepEqual(writes[1]?.change, { lastChannel: TWO });
  writes[1]?.end();
  await turn();
  // A pick back to the value the file held is written again: the page's own is what is compared.
  layout.remember(ONE);
  await turn();
  assert.deepEqual(writes[2]?.change, { lastChannel: ONE });
});

test("remember of what the page already holds writes nothing", async () => {
  const { layout, writes } = settings({ ...PREFS, lastChannel: ONE });
  await turn();
  layout.remember(ONE);
  await turn();
  assert.equal(writes.length, 0);
});

test("nothing is written before the first read of the settings, and what is chosen before it is written then", async () => {
  let answer: (prefs: Prefs) => void = () => {};
  const writes: ArgOf<"prefs:set">[] = [];
  const layout = startLayout(
    {
      prefs: () => new Promise((resolve) => (answer = resolve)),
      setPrefs: async (change) => void writes.push(change),
      onPrefs: () => () => {},
    },
    () => {},
  );
  layout.remember(TWO);
  await turn();
  assert.deepEqual(writes, [], "no write while the settings are not read");
  assert.equal(layout.get().lastChannel, TWO, "the page holds it");
  answer({ ...PREFS, folded: ["a"], columns: { sidebar: 300 }, lastChannel: ONE });
  await turn();
  assert.deepEqual(
    writes,
    [{ lastChannel: TWO }],
    "the choice wins over the file's, and is written once",
  );
  assert.deepEqual(
    layout.get(),
    { folded: ["a"], columns: { sidebar: 300 }, githubPanel: true, lastChannel: TWO },
    "the file's folds and widths are kept, not dropped by a write in flight",
  );
});

test("a choice made before the first read that is the file's own is not written", async () => {
  let answer: (prefs: Prefs) => void = () => {};
  const writes: ArgOf<"prefs:set">[] = [];
  const layout = startLayout(
    {
      prefs: () => new Promise((resolve) => (answer = resolve)),
      setPrefs: async (change) => void writes.push(change),
      onPrefs: () => () => {},
    },
    () => {},
  );
  layout.remember(ONE);
  answer({ ...PREFS, lastChannel: ONE });
  await turn();
  assert.deepEqual(writes, []);
});

test("a settings read that fails leaves nothing written", async () => {
  const writes: ArgOf<"prefs:set">[] = [];
  const layout = startLayout(
    {
      prefs: () => Promise.reject(new Error("no file")),
      setPrefs: async (change) => void writes.push(change),
      onPrefs: () => () => {},
    },
    () => {},
  );
  layout.remember(TWO);
  await turn();
  assert.deepEqual(writes, []);
});
