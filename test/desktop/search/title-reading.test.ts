/**
 * The search by title against the real reading store (search by title design 2026-12-22, D3 and the review's cases of round 1): a title delivered to the
 * screens while the search is open, and a thread the window read and then let go. The thread's bot comes from a verified root or from the reading's thread when it
 * holds its root, never from a stub, so a thread the window let go is opened again.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Reading } from "../../../app/host-interface.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import { createSearch } from "../../../app/pages/shell/search/model.ts";
import { head } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { done, FakeHost, found, ManualClock, until } from "./rig.ts";

const filled = (v: number, n: number) => new Uint8Array(n).fill(v);
const hex = (v: number, n: number) => v.toString(16).padStart(2, "0").repeat(n);
const ALICE = 2;
const BOT = 3;
const CH = 1;
const TITLE = { title: "the needle title" };
const OLD = { title: "the haystack title" };
const thread = { device: hex(ALICE, 32), name: hex(1, 16) };
const key = hex(ALICE, 32) + hex(1, 16);

/** A message as the screens are delivered it. */
function view(
  sender: number,
  position: number,
  o: { row?: RowName; to?: number; thread?: [number, number]; content: unknown },
) {
  return {
    do: "message",
    position,
    channel: filled(CH, 32),
    sender: filled(sender, 32),
    name: filled(position, 16),
    epoch: filled(9, 32),
    time: 1_700_000_000_000 + position * 1000,
    ...head(o.row ?? "title"),
    blobs: [],
    again: false,
    files: [],
    ...(o.to !== undefined && { to: filled(o.to, 32) }),
    ...(o.thread && { thread: { device: filled(o.thread[0], 32), name: filled(o.thread[1], 16) } }),
    text: JSON.stringify(o.content),
  };
}
const rootView = () => view(ALICE, 1, { row: "prompt", to: BOT, content: { text: "go" } });
const titleView = (position: number, content: unknown) =>
  view(BOT, position, { thread: [ALICE, 1], content });
const rootCand = () => ({
  channel: hex(CH, 32),
  position: 1,
  sender: hex(ALICE, 32),
  time: 1_700_000_001_000,
  row: "prompt" as const,
  name: hex(1, 16),
});
const titleCand = (position: number) => ({
  channel: hex(CH, 32),
  position,
  sender: hex(BOT, 32),
  time: 1_700_000_000_000 + position * 1000,
  row: "title" as const,
  name: hex(position, 16),
  thread,
  root: 1,
});

/** The search over a real reading store, which the test tells as the link would; `run` tells every position of the batch the search asks. */
function rig() {
  const told: ((e: Reading) => void)[] = [];
  const tell = (e: Reading) => {
    for (const l of told) l(e);
  };
  const store = startReading(
    {
      onReading: (l: (e: Reading) => void) => {
        told.push(l);
        return () => {};
      },
      onDevices: () => () => {},
    } as never,
    { messages: true },
  );
  const host = new FakeHost();
  const search = createSearch({
    host,
    reading: store,
    clock: new ManualClock(),
    now: () => 1_800_000_000_000,
  });
  /** A run of `query` over `list` (newest first); the batch it asks is told from `texts`, the root with its bot. Returns the positions found and the batch asked. */
  async function run(query: string, list: object[], texts: Record<number, unknown>) {
    host.list = { is: "candidates", list: list as never };
    const before = host.opens.length;
    search.start(query, { is: "everywhere" });
    await until(
      "asked or done",
      () => host.opens.length > before || search.snapshot().state === "done",
    );
    const asked = host.opens.length > before ? (host.opens.at(-1)?.positions ?? []) : [];
    if (asked.length > 0) {
      const r = host.opens.at(-1)?.run ?? 0;
      for (const p of [...asked].sort((a, b) => a - b))
        tell({
          is: "found",
          value:
            p === 1
              ? found(r, p, JSON.stringify({ text: "go" }), hex(BOT, 32))
              : found(r, p, JSON.stringify(texts[p] ?? { text: "go" })),
        });
      tell({ is: "found", value: done(r) });
      await until("done", () => search.snapshot().state === "done");
    }
    return { results: search.snapshot().results.map((r) => r.position), asked };
  }
  return { store, search, host, tell, run };
}

const readOnce = (r: ReturnType<typeof rig>) =>
  until(
    "the thread is read",
    () => r.store.snapshot().reading.channels.get(hex(CH, 32))?.threads.get(key)?.bot !== undefined,
  );
const letGo = (r: ReturnType<typeof rig>, positions: number[]) =>
  r.tell({
    is: "dropped",
    value: {
      channel: filled(CH, 32),
      gone: [
        { device: filled(ALICE, 32), name: filled(1, 16) },
        ...positions.map((p) => ({ device: filled(BOT, 32), name: filled(p, 16) })),
      ],
    },
  } as never);

test("a thread read, then let go by the window, is found by its title again: the root is opened beside the title, the reading holding none of it", async () => {
  const r = rig();
  r.tell({ is: "delivered", views: [rootView(), titleView(2, TITLE)] as never });
  await readOnce(r);
  const list = [titleCand(2)];
  const held = await r.run("needle", list, { 2: TITLE });
  assert.deepEqual(held.results, [2], "read: found by its title");
  assert.deepEqual(held.asked, [2], "the reading holds the root: nothing more is opened");
  letGo(r, [2]);
  assert.equal(
    r.store.snapshot().reading.channels.get(hex(CH, 32))?.threads.get(key)?.bot,
    undefined,
  );
  r.search.close();
  const gone = await r.run("needle", list, { 2: TITLE });
  assert.deepEqual(
    gone.results,
    [2],
    "the same thread, its title unchanged, after the window let it go",
  );
  assert.deepEqual(
    gone.asked,
    [1],
    "the title is cached, its root is opened: the reading no longer holds it",
  );
  r.store.stop();
});

test("D3: a title delivered while the search is open, its thread then let go by the window, is found by the next run: the root, delivered too, names the bot", async () => {
  const r = rig();
  assert.deepEqual((await r.run("nothing", [titleCand(2), rootCand()], {})).results, []);
  r.tell({ is: "delivered", views: [rootView(), titleView(2, TITLE)] as never });
  await readOnce(r);
  letGo(r, [2]);
  const before = r.host.opens.length;
  const next = await r.run("needle", [titleCand(2), rootCand()], {});
  assert.equal(
    r.host.opens.length,
    before,
    "nothing was asked: the cache holds the title and the delivered root's bot",
  );
  assert.deepEqual(next.results, [2]);
  r.store.stop();
});

test("D3: a title delivered alone, its thread unknown, is found by the next run, which opens the root", async () => {
  const r = rig();
  await r.run("nothing", [{ ...rootCand(), position: 9, name: hex(9, 16), row: "title" }], {});
  r.tell({ is: "delivered", views: [titleView(2, TITLE)] as never });
  r.search.close();
  const next = await r.run("needle", [titleCand(2), rootCand()], {});
  assert.deepEqual(next.results, [2]);
  assert.deepEqual(next.asked, [1], "only the root is opened, the title is cached");
  r.store.stop();
});

test("D3: a newer title delivered live, the thread then let go: the old title must not be found", async () => {
  const r = rig();
  await r.run("nothing", [titleCand(3), titleCand(2), rootCand()], {});
  r.tell({ is: "delivered", views: [rootView(), titleView(3, TITLE)] as never });
  await readOnce(r);
  letGo(r, [3]);
  const got = await r.run("haystack", [titleCand(3), titleCand(2), rootCand()], {
    2: OLD,
    3: TITLE,
  });
  assert.deepEqual(
    got.results,
    [],
    "`the haystack title` is the old title: the newest is `the needle title`",
  );
  r.store.stop();
});
