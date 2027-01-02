/**
 * The notifications over the whole chain (whole-threads design 8 and 11): the link's effects through the hub and its replay log to a page's
 * reading store and notifier, with threads that are still on their way, a lost connection, a relay restart and pages opened late.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeviceRow, DevicesState, Reading } from "../../../app/host-interface.ts";
import type { RelayEvent } from "../../../app/link/connection.ts";
import { Hub } from "../../../app/link/hub.ts";
import { startNotifier } from "../../../app/pages/menu-panel/model/notifier.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import { readNoteId } from "../../../src/notification/note-id.ts";
import { AppCopy } from "../../../src/protocol/app-copy.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import type { AppEffect, AppLinkOptions } from "../../../src/protocol/index.ts";
import { storedOf } from "../../protocol/app-link-world.ts";
import { Disk } from "../../protocol/copy-rig.ts";
import { fill } from "../../relay/world.ts";
import { appScreens, bare, type Put, type World, world } from "../reading/whole-threads-world.ts";

const ticks = () => new Promise((resolve) => setImmediate(resolve));

const row = (id: string, kind: "app" | "bot"): DeviceRow => ({
  id,
  kind,
  shortForm: "",
  adder: { is: "none" },
  position: 0,
  active: true,
  isThisMac: kind === "app",
  addedWhileRemoving: false,
  isEarlierKeys: false,
});

/** An app whose link tells a hub, and the pages that hear it. */
function chain(w: World, options: Partial<AppLinkOptions> = {}) {
  const devices: DevicesState = {
    rows: [row(toHex(w.app.id), "app"), row(toHex(w.bot.id), "bot")],
    pendingEntry: false,
    removing: [],
    seenTogether: true,
    notes: {},
    avatars: {},
    cards: {},
  };
  const pages: { id: number; queue: Reading[]; tell(event: Reading): Promise<void> }[] = [];
  const hub = new Hub((message) => {
    if (message.is !== "event" || message.event !== "link:reading") return;
    for (const page of pages)
      if (message.to === undefined || message.to === page.id)
        page.queue.push(message.payload as Reading);
  });

  /** As the connection does: a run of `deliver` effects is one event. */
  const forward = (fx: readonly AppEffect[]) => {
    let views: unknown[] = [];
    const flush = () => {
      if (views.length) hub.heard({ do: "delivered", views } as RelayEvent);
      views = [];
    };
    for (const e of fx) {
      if (e.do === "deliver") views.push(e.out);
      else {
        flush();
        hub.heard(e as RelayEvent);
      }
    }
    flush();
  };
  const x = appScreens(w, { options, heard: (_, fx) => forward(fx) });
  let connected = false;

  /** Every page takes what the hub posted to it. */
  async function settle(): Promise<void> {
    for (const page of pages)
      for (let event = page.queue.shift(); event; event = page.queue.shift())
        await page.tell(event);
    await ticks();
  }

  /** A menu bar page: its reading store and its notifier, told what the hub holds. */
  async function open() {
    const listeners = new Set<(event: Reading) => void>();
    const reading = startReading(
      {
        onReading: (listener) => {
          listeners.add(listener);
          return () => void listeners.delete(listener);
        },
        onDevices: (listener) => {
          listener(devices);
          return () => {};
        },
      },
      { messages: true },
    );
    const link = { get: () => ({ gate: "paired" as const, devices }), subscribe: () => () => {} };
    const told: ("waiting" | "done")[] = [];
    startNotifier({
      host: {
        showNotification: (note) => {
          told.push(readNoteId(note.id)?.request === undefined ? "done" : "waiting");
          return Promise.resolve(undefined);
        },
        removeNotifications: () => Promise.resolve(undefined),
        deliveredNotifications: () => Promise.resolve([]),
      },
      reading,
      link,
      prefs: () => ({
        notifications: true,
        notifyWaiting: true,
        notifyDone: true,
        notifyChecks: true,
      }),
    });
    const page = {
      id: pages.length + 1,
      queue: [] as Reading[],
      tell: (event: Reading) =>
        new Promise<void>((resolve) => {
          const stop = reading.onValue((heard) => {
            if (heard !== event) return;
            stop();
            resolve();
          });
          for (const listener of [...listeners]) listener(event);
        }),
    };
    pages.push(page);
    hub.sync(page.id);
    await settle();
    return { told };
  }

  return {
    x,
    open,
    settle,
    connect(now = 0, from = 0) {
      // A new connection object resets the pages; a redial of the same one does not.
      if (!connected) hub.reset();
      connected = true;
      x.connect(now, from);
    },
    /** Answers gets until the start set is answered, and no more. */
    untilSettled() {
      const settled = () => x.effects.some((e) => e.do === "settled");
      while (x.owed.length && !settled()) x.answer();
      assert.ok(settled());
    },
  };
}

const ask = (w: World, text: string, thread?: Put): Put =>
  w.put(0, w.app, "prompt", { text }, { to: w.bot.id, ...(thread && { thread: bare(thread) }) });
/** The start of each prompt's turn, which the bot's items of the turn name. */
const turns = new WeakMap<Put, Put>();
const start = (w: World, prompt: Put, thread = prompt) => {
  const started = w.put(0, w.bot, "started", {}, { re: bare(prompt), thread: bare(thread) });
  turns.set(prompt, started);
  return started;
};
const ofTurn = (prompt: Put, thread: Put) => {
  const turn = turns.get(prompt);
  assert.ok(turn, "the prompt's turn started");
  return { re: bare(turn), thread: bare(thread) };
};
const answer = (w: World, prompt: Put, thread = prompt) =>
  w.put(0, w.bot, "closing", { texts: ["Done."] }, ofTurn(prompt, thread));
const request = (w: World, prompt: Put, thread = prompt) =>
  w.put(
    0,
    w.bot,
    "request",
    {
      at: 0,
      title: "Allow?",
      request: { type: "permission", toolName: "Bash", input: { command: "ls" } },
    },
    ofTurn(prompt, thread),
  );
/** A word the bot tells in the thread, or the length of a turn's work as its end draws it. */
const say = (w: World, prompt: Put, what: "tell" | "turn-end", thread = prompt) =>
  what === "tell"
    ? w.put(0, w.bot, "text", { say: what, markdown: "x" }, { thread: bare(thread) })
    : w.put(0, w.bot, "work-done", { duration: "4s" }, { thread: bare(thread) });
/** The bot's mark that the work of `thread` has ended. */
const endWork = (w: World, prompt: Put, thread = prompt) =>
  w.put(0, w.bot, "work-done", {}, { thread: bare(thread) });

/** A thread whose work ended: the start set does not ask it, the states do. */
function ended(w: World): Put {
  const T = ask(w, "go");
  start(w, T);
  answer(w, T);
  return T;
}

test("a request that arrives live in a thread not held yet is notified, once", async () => {
  for (const held of [false, true])
    for (const another of [false, true]) {
      const w = world();
      const T = ended(w);
      const U = ask(w, "other");
      if (another) start(w, U);
      const c = chain(w);
      const page = await c.open();
      c.connect();
      c.untilSettled();
      if (held) c.x.all();
      await c.settle();
      c.x.live(() => {
        const q = ask(w, "more", T);
        start(w, q, T);
        request(w, q, T);
        if (another) say(w, U, "tell");
      });
      c.x.all();
      await c.settle();
      assert.deepEqual(page.told, ["waiting"], JSON.stringify({ held, another }));
    }
});

test("a turn that ran while the connection was lost is notified once when its answer is read", async () => {
  const w = world();
  const T = ask(w, "go");
  const c = chain(w);
  const page = await c.open();
  c.connect();
  c.x.all();
  await c.settle();
  const from = w.s.wire.items.length;
  c.x.drop(2);
  start(w, T);
  answer(w, T);
  say(w, T, "turn-end");
  endWork(w, T);
  c.connect(600_000, from);
  c.x.all(600_001);
  await c.settle();
  assert.deepEqual(page.told, ["done"]);
});

test("what was written before the app started is not notified, however late its thread arrives", async () => {
  const w = world();
  ended(w);
  const waiting = ask(w, "wait");
  start(w, waiting);
  request(w, waiting);
  const c = chain(w);
  const page = await c.open();
  c.connect();
  c.x.all();
  await c.settle();
  assert.deepEqual(page.told, []);
});

test("a launch from the copy notifies nothing of what was written while the app was closed, and then what comes", async () => {
  const w = world();
  const T = ended(w);
  const U = ask(w, "at work");
  start(w, U);
  const disk = new Disk();
  const copy: AppLinkOptions["copy"] = (of) => new AppCopy({ ...of, disk });
  const before = chain(w, { copy });
  before.connect();
  before.x.all();
  before.x.link.saveCopy(true);
  const from = w.s.wire.items.length;

  // With the app closed: one thread ends its work, and another asks for an approval.
  answer(w, U);
  say(w, U, "turn-end");
  endWork(w, U);
  const meanwhile = ask(w, "more", T);
  start(w, meanwhile, T);
  request(w, meanwhile, T);

  const c = chain(w, { copy, stored: storedOf(before.x.rig.writes) });
  const page = await c.open();
  c.connect(0, from);
  // A page opened again before the relay's threads are in, as after a crash of the window.
  const late = await c.open();
  const did = c.x.effects.map((e) => e.do);
  assert.ok(did.indexOf("loaded") < did.indexOf("send"), "the copy's, before the relay is asked");
  await c.settle();
  c.x.all();
  await c.settle();
  assert.equal(c.x.effects.filter((e) => e.do === "loaded").length, 2);
  assert.deepEqual([page.told, late.told], [[], []]);

  c.x.live(() => {
    const q = ask(w, "again", U);
    start(w, q, U);
    request(w, q, U);
  });
  c.x.all();
  await c.settle();
  assert.deepEqual([page.told, late.told], [["waiting"], ["waiting"]]);
});

for (const launched of [false, true])
  for (const how of ["scrolling the channel back", "opening the thread"] as const)
    for (const fresh of [false, true])
      test(`${how} after a start ${launched ? "from the copy" : "with no copy"} tells no old end of work of a thread \`Done\`${fresh ? ", with something new in the channel" : ""}`, async () => {
        const w = world();
        const disk = new Disk();
        const copy: AppLinkOptions["copy"] = (of) => new AppCopy({ ...of, disk });
        const open = ask(w, "an open thread");
        start(w, open);
        const over = ask(w, "a thread that is over");
        start(w, over);
        answer(w, over);
        say(w, over, "turn-end");
        endWork(w, over);
        w.state(0, over, "done");
        const before = chain(w, { copy });
        before.connect();
        before.x.all();
        before.x.page(0, 1_000_000);
        before.x.all(1_000_001);
        before.x.link.saveCopy(true);
        const from = w.s.wire.items.length;
        if (fresh) say(w, open, "tell");

        const c = chain(w, launched ? { copy, stored: storedOf(before.x.rig.writes) } : {});
        const page = await c.open();
        c.connect(0, launched ? from : 0);
        await c.settle();
        c.x.all();
        await c.settle();
        assert.deepEqual(page.told, [], "the start itself");
        c.x.page(0, 9_000_000, how === "opening the thread" ? over : undefined);
        c.x.all(9_000_001);
        await c.settle();
        assert.ok(c.x.row(over), "the thread is drawn");
        assert.deepEqual(page.told, []);
      });

for (const [what, launched, refused] of [
  ["a start whose states the relay refuses", false, true],
  ["a start whose open threads are still to come", false, false],
  ["a launch from the copy of which the relay refuses all it asks", true, true],
] as const)
  test(`${what} notifies nothing old, and what comes live at once`, async () => {
    const w = world();
    const T = ended(w);
    const U = ask(w, "at work");
    start(w, U);
    w.state(0, T, "active"); // the states' to ask, with no copy
    const disk = new Disk();
    const copy: AppLinkOptions["copy"] = (of) => new AppCopy({ ...of, disk });
    const before = chain(w, { copy });
    before.connect();
    before.x.all();
    before.x.link.saveCopy(true);
    const from = w.s.wire.items.length;
    // With the app closed: an approval, and a new thread that is over and not `Done`.
    const meanwhile = ask(w, "more", U);
    start(w, meanwhile, U);
    request(w, meanwhile, U);
    w.state(0, ended(w), "active");

    const c = chain(w, launched ? { copy, stored: storedOf(before.x.rig.writes) } : {});
    const page = await c.open();
    c.connect(0, launched ? from : 0);
    const connected = c.x.effects.length; // past the copy's own `states`
    if (!launched) c.untilSettled();
    for (let n = 0; refused && c.x.owed.length; n++) {
      assert.ok(n < 100, "the refusals end");
      c.x.answer(0, 1, 1);
    }
    await c.settle();
    assert.deepEqual(page.told, []);

    const q = c.x.live(() => {
      const again = ask(w, "again", U);
      start(w, again, U);
      request(w, again, U);
      return again;
    });
    // Of what is owed, the relay answers only what the live messages ask.
    for (const get of [...c.x.owed])
      if (get.positions.some((p) => p.position >= q.position)) c.x.answer(c.x.owed.indexOf(get));
    await c.settle();
    assert.ok(!c.x.effects.slice(connected).some((e) => e.do === "states"));
    assert.deepEqual(page.told, ["waiting"]);
  });

test("a page opened during the start or after it notifies only what is written from then on", async () => {
  for (const when of ["during", "after"] as const) {
    const w = world();
    const T = ended(w);
    const waiting = ask(w, "wait");
    start(w, waiting);
    request(w, waiting);
    const c = chain(w);
    c.connect();
    c.untilSettled();
    if (when === "after") c.x.all();
    const page = await c.open();
    c.x.all();
    await c.settle();
    assert.deepEqual(page.told, [], when);
    c.x.live(() => {
      const q = ask(w, "more", T);
      start(w, q, T);
      answer(w, q, T);
      say(w, q, "turn-end", T);
      endWork(w, q, T);
    });
    c.x.all();
    await c.settle();
    assert.deepEqual(page.told, ["done"], when);
  }
});

test("after a relay restart only what was written since is notified", async () => {
  const w = world();
  const T = ended(w);
  const waiting = ask(w, "wait");
  start(w, waiting);
  request(w, waiting);
  const c = chain(w);
  const page = await c.open();
  c.connect();
  c.x.all();
  await c.settle();
  c.x.drop(2);
  w.s.wire.incarnation = fill(9, 16);
  c.connect(600_000, 0);
  c.x.all(600_001);
  await c.settle();
  assert.deepEqual(page.told, [], "the restart itself says nothing");
  c.x.live(() => {
    const q = ask(w, "more", T);
    start(w, q, T);
    request(w, q, T);
  }, 600_002);
  c.x.all(600_002);
  await c.settle();
  assert.deepEqual(page.told, ["waiting"]);
});

test("after a relay restart, opening a thread closed on another Mac tells no old end of work", async () => {
  for (const how of ["thread", "channel"] as const) {
    const w = world();
    w.put(0, w.app, "text", { markdown: "chat" });
    const c = chain(w);
    const page = await c.open();
    c.connect();
    c.x.all();
    await c.settle();
    c.x.drop(2);
    const U = ask(w, "work from the other Mac");
    start(w, U);
    answer(w, U);
    say(w, U, "turn-end");
    w.state(0, U, "done");
    w.s.wire.incarnation = fill(9, 16);
    c.connect(600_000, 0);
    c.x.all(600_001);
    await c.settle();
    assert.ok(c.x.row(U), "what was written meanwhile comes whole, as after any reconnect");
    c.x.page(0, 9_000_000, how === "thread" ? U : undefined);
    c.x.all(9_000_001);
    await c.settle();
    assert.ok(c.x.row(U), `${how}: the thread is drawn`);
    assert.deepEqual(page.told, [], how);
  }
});
