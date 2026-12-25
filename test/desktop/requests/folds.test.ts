// The board's fold store (`requests/board/folds.ts`, issue 620) over a host of the settings whose writes the test ends by hand: the first
// read, the writes, the echo of an older one, and the folds of a channel or a pairing that ended. Synthetic ids.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArgOf, Prefs } from "../../../app/host-interface.ts";
import { startFolds } from "../../../app/pages/requests/board/folds.ts";
import { DEFAULT_PREFS } from "../../../desktop/main/prefs.ts";

const turn = () => new Promise((resolve) => setImmediate(resolve));
const [ONE, TWO, THREE] = ["1a".repeat(32), "2b".repeat(32), "3c".repeat(32)] as const;
const STORED = { [ONE]: { folded: true }, [TWO]: { openInActive: true } } as const;

function settings(folds?: Prefs["folds"]) {
  const writes: { change: ArgOf<"prefs:set">; end(failed?: boolean): void }[] = [];
  let listener: (prefs: Prefs) => void = () => {};
  let answer: (prefs: Prefs) => void = () => {};
  const held = new Promise<Prefs>((resolve) => {
    answer = resolve;
  });
  const store = startFolds({
    prefs: () => held,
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
  });
  const prefs = (now?: Prefs["folds"]): Prefs => ({
    ...DEFAULT_PREFS,
    ...(now && { folds: now }),
  });
  return {
    store,
    writes,
    /** Answers the first read with the stored folds. */
    async read() {
      answer(prefs(folds));
      await turn();
    },
    hear: (now?: Prefs["folds"]) => listener(prefs(now)),
  };
}

const changes = (writes: { change: ArgOf<"prefs:set"> }[]) => writes.map((write) => write.change);

test("there are no folds until the settings are read, and then the stored ones; with none stored, an empty map", async () => {
  const kept = settings(STORED);
  assert.equal(kept.store.get(), undefined);
  let told = 0;
  kept.store.subscribe(() => void told++);
  await kept.read();
  assert.deepEqual(kept.store.get(), STORED);
  assert.ok(told > 0);
  assert.deepEqual(kept.writes, []);
  const none = settings();
  await none.read();
  assert.deepEqual(none.store.get(), {});
});

test("a channel's fold set is drawn at once and written alone, an empty one as a removal, one write at a time", async () => {
  const { store, writes, read } = settings(STORED);
  await read();
  store.set(THREE, { folded: true });
  store.set(ONE, {});
  assert.deepEqual(store.get(), { [TWO]: { openInActive: true }, [THREE]: { folded: true } });
  await turn();
  assert.deepEqual(changes(writes), [{ folds: { [THREE]: { folded: true } } }], "one at a time");
  writes[0]?.end();
  await turn();
  assert.deepEqual(changes(writes)[1], { folds: { [ONE]: {} } });
});

test("while a fold is being written, what is heard is older and leaves the page's; after it, what is heard stands", async () => {
  const { store, writes, read, hear } = settings({});
  await read();
  store.set(ONE, { folded: true });
  hear({});
  assert.deepEqual(store.get(), { [ONE]: { folded: true } });
  await turn();
  writes[0]?.end(true);
  await turn();
  hear();
  assert.deepEqual(store.get(), { [ONE]: { folded: true } }, "settings that name no fold");
  hear({ [TWO]: { folded: true } });
  assert.deepEqual(store.get(), { [TWO]: { folded: true } });
});

test("a deleted channel loses its fold in one write and the others keep theirs; with all kept, nothing is written", async () => {
  const { store, writes, read } = settings(STORED);
  await read();
  store.keep(() => true);
  await turn();
  assert.deepEqual(writes, []);
  store.keep((channel) => channel !== ONE);
  assert.deepEqual(store.get(), { [TWO]: { openInActive: true } });
  await turn();
  assert.deepEqual(changes(writes), [{ folds: { [ONE]: {} } }]);
});

test("the end of a pairing leaves no fold", async () => {
  const { store, writes, read } = settings(STORED);
  await read();
  store.keep(() => false);
  assert.deepEqual(store.get(), {});
  await turn();
  assert.deepEqual(changes(writes), [{ folds: { [ONE]: {}, [TWO]: {} } }]);
});

test("a deletion and a pairing's end known before the settings are read apply once they are", async () => {
  const one = settings(STORED);
  one.store.keep((channel) => channel !== ONE);
  one.store.keep((channel) => channel !== THREE);
  await turn();
  assert.deepEqual(one.writes, [], "nothing before the read");
  await one.read();
  assert.deepEqual(one.store.get(), { [TWO]: { openInActive: true } });
  assert.deepEqual(changes(one.writes), [{ folds: { [ONE]: {} } }]);

  const ended = settings(STORED);
  ended.store.keep(() => false);
  // A later call that keeps everything does not bring them back.
  ended.store.keep(() => true);
  await ended.read();
  assert.deepEqual(ended.store.get(), {});
});

test("a deletion known after a refused read applies once the settings are heard", async () => {
  const writes: ArgOf<"prefs:set">[] = [];
  let hear: (prefs: Prefs) => void = () => {};
  const store = startFolds({
    prefs: () => Promise.reject(new Error("no file")),
    setPrefs: async (change) => void writes.push(change),
    onPrefs(heard) {
      hear = heard;
      return () => {};
    },
  });
  await turn();
  store.keep((channel) => channel !== ONE);
  await turn();
  assert.deepEqual(writes, [], "nothing before the settings are read");
  hear({ ...DEFAULT_PREFS, folds: STORED });
  await turn();
  assert.deepEqual(store.get(), { [TWO]: { openInActive: true } });
  assert.deepEqual(writes, [{ folds: { [ONE]: {} } }]);
});

test("a settings read that fails leaves no fold to draw over and nothing written", async () => {
  const writes: ArgOf<"prefs:set">[] = [];
  const store = startFolds({
    prefs: () => Promise.reject(new Error("no file")),
    setPrefs: async (change) => void writes.push(change),
    onPrefs: () => () => {},
  });
  await turn();
  assert.deepEqual(store.get(), {}, "the headings are drawn as never touched");
  store.set(ONE, { folded: true });
  await turn();
  assert.deepEqual(writes, []);
});

test("settings heard before the first read is refused are kept", async () => {
  let hear: (prefs: Prefs) => void = () => {};
  let refuse: (error: Error) => void = () => {};
  const store = startFolds({
    prefs: () =>
      new Promise((_resolve, reject) => {
        refuse = reject;
      }),
    setPrefs: async () => {},
    onPrefs(heard) {
      hear = heard;
      return () => {};
    },
  });
  hear({ ...DEFAULT_PREFS, folds: STORED });
  refuse(new Error("no file"));
  await turn();
  assert.deepEqual(store.get(), STORED);
});
