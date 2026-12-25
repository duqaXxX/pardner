/**
 * The shell's stores of the host (plan 4): what listens before anything is drawn, the sections open in this window, and this Mac's widths
 * with one write at a time, which an echo or another window's change never takes back.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ArgOf,
  EVENT_METHODS,
  type HostApi,
  type Prefs,
} from "../../../app/host-interface.ts";
import { startLayout, startShell } from "../../../app/pages/shell/state.ts";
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

test("the widths stored come in with no section open, and the appearance is shown", async () => {
  const { layout, themes } = settings({ ...PREFS, columns: { sidebar: 300 } });
  await turn();
  assert.deepEqual(layout.get(), { open: [], columns: { sidebar: 300 }, githubPanel: true });
  assert.deepEqual(themes, ["Light"]);
});

test("the open sections are this page's alone: nothing is written, a change heard leaves them, and another page starts with none", async () => {
  const { layout, writes, hear } = settings();
  await turn();
  layout.openSections(["a", "b"]);
  hear({ ...PREFS, appearance: "Dark" });
  await turn();
  assert.deepEqual(layout.get().open, ["a", "b"]);
  assert.deepEqual(writes, []);
  assert.deepEqual(settings().layout.get().open, []);
});

test("the GitHub panel's switch is off until it is read, and follows it also while this window writes", async () => {
  const { layout, writes, hear } = settings();
  assert.equal(layout.get().githubPanel, false, "no button for a moment before it is read");
  await turn();
  assert.equal(layout.get().githubPanel, true);
  layout.remember(ONE);
  hear({ ...PREFS, githubPanel: false });
  assert.deepEqual(layout.get(), { open: [], columns: {}, githubPanel: false, lastChannel: ONE });
  assert.equal(writes.length, 0, "the write is on its way");
});

test("two choices made while the first write is in flight are written one at a time in order", async () => {
  const { layout, writes } = settings();
  await turn();
  layout.remember(ONE);
  layout.remember(TWO);
  await turn();
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ lastChannel: ONE }],
    "the second waits for the first",
  );
  writes[0]?.end();
  await turn();
  assert.deepEqual(writes[1]?.change, { lastChannel: TWO });
  assert.deepEqual(layout.get().lastChannel, TWO);
});

test("while a write is in flight, a change heard applies its appearance and leaves the page's widths", async () => {
  const { layout, writes, themes, hear } = settings();
  await turn();
  layout.remember(ONE);
  await turn();
  hear({ ...PREFS, appearance: "Dark", columns: { sidebar: 222 } });
  assert.deepEqual(layout.get().columns, {});
  assert.equal(themes.at(-1), "Dark");
  writes[0]?.end();
  await turn();
  hear({ ...PREFS, columns: { sidebar: 222 } });
  assert.deepEqual(layout.get().columns, { sidebar: 222 }, "and after it, all");
});

test("a write that is refused does not stop the next, and leaves the page's choice", async () => {
  const { layout, writes } = settings();
  await turn();
  layout.remember(ONE);
  layout.remember(TWO);
  await turn();
  writes[0]?.end(true);
  await turn();
  assert.deepEqual(writes[1]?.change, { lastChannel: TWO });
  assert.deepEqual(layout.get().lastChannel, TWO);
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
              // The settings are read into the layout, which takes no other shape.
              return Promise.resolve(method === "prefs" ? PREFS : null);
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

test("remember writes the channel through the queue, in order with the widths, and keeps what was written in the page", async () => {
  const { layout, writes } = settings({ ...PREFS, lastChannel: ONE });
  await turn();
  layout.size((now) => ({ ...now, sidebar: 260 }));
  layout.settle();
  layout.remember(TWO);
  assert.equal(layout.get().lastChannel, TWO, "in the page at once");
  await turn();
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ columns: { sidebar: 260 } }],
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
  answer({ ...PREFS, columns: { sidebar: 300 }, lastChannel: ONE });
  await turn();
  assert.deepEqual(
    writes,
    [{ lastChannel: TWO }],
    "the choice wins over the file's, and is written once",
  );
  assert.deepEqual(
    layout.get(),
    { open: [], columns: { sidebar: 300 }, githubPanel: true, lastChannel: TWO },
    "the file's widths are kept, not dropped by a write in flight",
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

const [BOT_ONE, BOT_TWO] = ["cd".repeat(32), "ef".repeat(32)] as const;

test("a repository picked is kept for its channel and bot alone, in the page at once and written with the other picks", async () => {
  const { layout, writes } = settings({
    ...PREFS,
    githubRepositories: { [`${ONE}/${BOT_ONE}`]: "api" },
  });
  const { picks } = layout;
  assert.equal(picks.of(ONE, BOT_ONE), undefined, "none until the settings are read");
  await turn();
  assert.equal(picks.of(ONE, BOT_ONE), "api");
  assert.equal(picks.of(ONE, BOT_TWO), undefined, "another bot of the channel has its own");
  assert.equal(picks.of(TWO, BOT_ONE), undefined);
  let told = 0;
  picks.subscribe(() => void told++);
  picks.pick(ONE, BOT_TWO, "web");
  assert.equal(picks.of(ONE, BOT_TWO), "web");
  assert.equal(picks.of(ONE, BOT_ONE), "api");
  assert.equal(told, 1);
  await turn();
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ githubRepositories: { [`${ONE}/${BOT_ONE}`]: "api", [`${ONE}/${BOT_TWO}`]: "web" } }],
  );
});

test("while a pick is being written, what is heard of the picks is older and leaves the page's", async () => {
  const { layout, writes, hear } = settings();
  await turn();
  layout.picks.pick(ONE, BOT_ONE, "web");
  hear({ ...PREFS, githubRepositories: { [`${ONE}/${BOT_ONE}`]: "api" } });
  assert.equal(layout.picks.of(ONE, BOT_ONE), "web");
  await turn();
  writes[0]?.end();
  await turn();
  hear({ ...PREFS, githubRepositories: { [`${ONE}/${BOT_ONE}`]: "api" } });
  assert.equal(layout.picks.of(ONE, BOT_ONE), "api");
});

test("the picks of the channels no longer kept go in one write, and with all kept nothing is written", async () => {
  const stored = {
    [`${ONE}/${BOT_ONE}`]: "api",
    [`${ONE}/${BOT_TWO}`]: "web",
    [`${TWO}/${BOT_ONE}`]: "docs",
  };
  const { layout, writes } = settings({ ...PREFS, githubRepositories: stored });
  layout.keepPicks(() => false);
  await turn();
  assert.equal(writes.length, 0, "nothing before the settings are read");
  layout.keepPicks(() => true);
  await turn();
  assert.equal(writes.length, 0);
  layout.keepPicks((channel) => channel !== ONE);
  await turn();
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ githubRepositories: { [`${TWO}/${BOT_ONE}`]: "docs" } }],
  );
  writes[0]?.end();
  await turn();
  layout.keepPicks(() => false);
  await turn();
  assert.deepEqual(writes[1]?.change, { githubRepositories: {} });
  writes[1]?.end();
  await turn();
  layout.keepPicks(() => false);
  await turn();
  assert.equal(writes.length, 2, "an empty map is not written again");
});

// The usage boxes left open, by their bots' ids.

const [BOT_THREE] = ["12".repeat(32)] as const;

test("a usage box opened is kept by its bots' ids, in the page at once and written with the other open ones", async () => {
  const { layout, writes } = settings({ ...PREFS, openUsage: [BOT_THREE] });
  assert.equal(layout.get().openUsage, undefined, "none until the settings are read");
  await turn();
  assert.deepEqual(layout.get().openUsage, [BOT_THREE]);
  layout.foldUsage([BOT_ONE, BOT_TWO], true);
  assert.deepEqual(layout.get().openUsage, [BOT_THREE, BOT_ONE, BOT_TWO]);
  await turn();
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ openUsage: [BOT_THREE, BOT_ONE, BOT_TWO] }],
  );
});

test("a usage box closed takes every id of its bots away and leaves the other boxes' ids", async () => {
  const { layout, writes } = settings({ ...PREFS, openUsage: [BOT_ONE, BOT_THREE, BOT_TWO] });
  await turn();
  layout.foldUsage([BOT_ONE, BOT_TWO], false);
  assert.deepEqual(layout.get().openUsage, [BOT_THREE]);
  await turn();
  assert.deepEqual(writes[0]?.change, { openUsage: [BOT_THREE] });
});

test("a usage box opened again writes each id once", async () => {
  const { layout } = settings({ ...PREFS, openUsage: [BOT_ONE] });
  await turn();
  layout.foldUsage([BOT_ONE, BOT_TWO], true);
  assert.deepEqual(layout.get().openUsage, [BOT_ONE, BOT_TWO], "a bot that joined an open box");
});

test("while a fold of a usage box is being written, what is heard of them is older and leaves the page's", async () => {
  const { layout, writes, hear } = settings();
  await turn();
  layout.foldUsage([BOT_ONE], true);
  hear({ ...PREFS, openUsage: [BOT_TWO] });
  assert.deepEqual(layout.get().openUsage, [BOT_ONE]);
  await turn();
  writes[0]?.end();
  await turn();
  hear({ ...PREFS, openUsage: [BOT_TWO] });
  assert.deepEqual(layout.get().openUsage, [BOT_TWO]);
});

test("the open usage boxes go in one write, and with none open nothing is written", async () => {
  const { layout, writes } = settings({ ...PREFS, openUsage: [BOT_ONE, BOT_TWO] });
  layout.forgetUsage();
  await turn();
  assert.equal(writes.length, 0, "nothing before the settings are read");
  layout.forgetUsage();
  await turn();
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ openUsage: [] }],
  );
  writes[0]?.end();
  await turn();
  layout.forgetUsage();
  await turn();
  assert.equal(writes.length, 1);
});

test("a filter changed is written for its channel alone", async () => {
  const { layout, writes } = settings({ ...PREFS, stateFilters: { [TWO]: ["done"] } });
  await turn();
  layout.filterStates(ONE, ["active"]);
  assert.deepEqual(layout.get().stateFilters, { [ONE]: ["active"], [TWO]: ["done"] });
  await turn();
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ stateFilters: { [ONE]: ["active"] } }],
  );
});

test("a filter changed before the settings are read stands over the one they hold, beside the others", async () => {
  const columns = { sidebar: 300 };
  const { layout, writes } = settings({
    ...PREFS,
    columns,
    stateFilters: { [ONE]: ["verify"], [TWO]: ["done"] },
  });
  layout.filterStates(ONE, ["active", "verify", "publish", "done"]);
  await turn();
  assert.deepEqual(layout.get().stateFilters, {
    [ONE]: ["active", "verify", "publish", "done"],
    [TWO]: ["done"],
  });
  assert.deepEqual(layout.get().columns, columns, "the file's widths are still heard");
  assert.deepEqual(
    writes.map((write) => write.change),
    [{ stateFilters: { [ONE]: ["active", "verify", "publish", "done"] } }],
  );
});
