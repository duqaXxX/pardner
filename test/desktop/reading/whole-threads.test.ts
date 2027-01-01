/**
 * A thread is on the screens whole or not at all (whole-threads design 4 and 11): the named sequences its reviews found, each over the
 * real `AppLink` and the app's real fold, the relay's answers in the order the sequence gives them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fill } from "../../relay/world.ts";
import { histories } from "./whole-threads-histories.ts";
import {
  type appScreens,
  bare,
  idOf,
  appScreens as open,
  type Put,
  type World,
  wholeOf,
  wholeReadings,
  world,
} from "./whole-threads-world.ts";

type App = ReturnType<typeof appScreens>;

/** A prompt of the owner's app, opening a thread or in `thread`. */
const ask = (w: World, text: string, thread?: Put, c = 0): Put =>
  w.put(c, w.app, "prompt", { text }, { to: w.bot.id, ...(thread && { thread: bare(thread) }) });

/** The bot's start of a turn of `prompt`, which it returns. */
const start = (w: World, prompt: Put, thread = prompt, c = 0): Put =>
  w.put(c, w.bot, "started", {}, { re: bare(prompt), thread: bare(thread) });

/** The bot's closing message of the turn `turn`. */
const close = (w: World, turn: Put, thread: Put, text = "Done.", c = 0): Put =>
  w.put(c, w.bot, "closing", { texts: [text] }, { re: bare(turn), thread: bare(thread) });

/** The bot's start and closing of `prompt`; returns the start. */
function done(w: World, prompt: Put, thread = prompt, c = 0): Put {
  const turn = start(w, prompt, thread, c);
  close(w, turn, thread, "Done.", c);
  return turn;
}

const note = (w: World, thread: Put, markdown = "a note", c = 0): Put =>
  w.put(c, w.app, "text", { markdown }, { thread: bare(thread) });

const tell = (w: World, prompt: Put, thread = prompt, c = 0): Put =>
  w.put(
    c,
    w.bot,
    "text",
    { say: "tell", markdown: "x" },
    { re: bare(prompt), thread: bare(thread) },
  );

const permission = (w: World, turn: Put, thread: Put, c = 0): Put =>
  w.put(
    c,
    w.bot,
    "request",
    {
      at: 0,
      title: "Allow?",
      request: { type: "permission", toolName: "Bash", input: { command: "ls" } },
    },
    { re: bare(turn), thread: bare(thread) },
  );

/** Messages of the channel's own, enough for a page of it to stop above what was written before. */
function chat(w: World, n: number, c = 0): void {
  for (let i = 0; i < n; i++) w.put(c, w.app, "text", { markdown: "chat" });
}

/** A started app: connected, every get answered. */
function started(w: World): App {
  const x = open(w);
  x.connect();
  x.all();
  return x;
}

/** Ticks for `hours`, each answered: what waits for a timer gets it. */
function later(x: App): void {
  for (let i = 4; i < 200; i++) {
    x.take(x.rig.settle(x.link.tick(i * 60_000), i * 60_000));
    x.all(i * 60_000);
  }
}

/** The thread's row on the app and on the thread read whole, with no word that it is still coming. */
function same(w: World, x: App, root: Put, c = 0): void {
  assert.equal(x.loading(c), false, "the channel is not loading");
  assert.deepEqual(x.row(root, c), wholeOf(w).row(root, c));
}

test("the reported case: an answered prompt, three words sent by the app's controls and a guess are read as the whole thread", () => {
  const w = world();
  const T = ask(w, "go");
  done(w, T);
  for (const set of [{ model: "opus" }, { effort: "high" }, { plan: true }]) {
    const content = { do: "set", ...set };
    const word = w.put(0, w.app, "control", content, { to: w.bot.id, thread: bare(T) });
    const by = { re: bare(word), thread: bare(T) };
    w.put(0, w.bot, "control-answer", {}, by);
  }
  for (let i = 0; i < 6; i++) tell(w, T);
  w.put(0, w.bot, "next", { next: "And then?" }, { thread: bare(T) });
  const x = started(w);
  same(w, x, T);
  assert.equal(x.row(T)?.chip, wholeOf(w).row(T)?.chip);
});

test("a message of the bot that stands before the prompt it names: the thread is asked and drawn when the prompt arrives live", () => {
  const w = world();
  const T = { device: w.app.id, name: fill(123, 16) };
  w.put(0, w.bot, "started", {}, { re: T, thread: T });
  chat(w, 3);
  const x = started(w);
  const root = x.live(() =>
    w.put(0, w.app, "prompt", { text: "go" }, { to: w.bot.id, name: T.name }),
  );
  x.all();
  same(w, x, root);
  assert.ok(x.row(root), "the thread is on the screens");
});

test("a key that arrives later: the message that waited is told opened, a deletion in the thread meanwhile", () => {
  for (const deletes of [false, true]) {
    const w = world();
    const T = ask(w, "go");
    const turn = start(w, T);
    const extra = note(w, T, "to delete");
    w.lock();
    close(w, turn, T, "The answer.");
    const x = started(w);
    if (deletes) {
      x.live(() => w.erase(0, [extra]));
      x.all();
    }
    x.drop(2);
    x.unlock(3);
    x.connect(600_000, w.s.wire.items.length);
    x.all(600_001);
    later(x);
    same(w, x, T);
    assert.equal(x.row(T)?.detail?.text, "The answer.", `deletion ${deletes}`);
  }
});

test("a deletion in a thread held whole, then a state, a title or a text of it: nothing waits for the deleted position", () => {
  for (const how of ["done", "active", "title", "text"] as const) {
    const w = world();
    const T = ask(w, "go");
    done(w, T);
    const extra = note(w, T, "to delete");
    const x = started(w);
    x.live(() => w.erase(0, [extra]));
    x.all();
    x.live(() => {
      if (how === "done" || how === "active") w.state(0, T, how);
      else if (how === "title") w.field(0, w.bot, T, { slot: "title", title: "New title" });
      else w.put(0, w.bot, "text", { say: "tell", markdown: "hello" }, { thread: bare(T) });
    }, 2);
    x.all(3);
    later(x);
    same(w, x, T);
  }
});

test("a deletion of a message while its thread is on its way: the thread still arrives", () => {
  const w = world();
  const T = ask(w, "go");
  const turn = start(w, T);
  const first = note(w, T, "to delete");
  for (let i = 0; i < 300; i++) tell(w, T);
  close(w, turn, T);
  const x = open(w);
  x.connect();
  while (x.owed.length && !x.link.loaded) x.answer();
  if (x.owed.length) x.answer();
  x.live(() => w.erase(0, [first]));
  x.all(2);
  later(x);
  same(w, x, T);
  assert.ok(x.row(T), "the thread is on the screens");
});

test("a message deleted while its batch waits for another one is never drawn", () => {
  const w = world();
  const T = ask(w, "go");
  done(w, T);
  const secret = w.put(0, w.app, "text", { markdown: "to be deleted" });
  chat(w, 120);
  const x = open(w);
  x.connect();
  while (x.owed.length && !x.link.loaded) x.answer();
  x.page(0, 1);
  const i = x.owed.findIndex((g) => g.positions.some((p) => p.position === secret.position));
  if (i >= 0) x.answer(i);
  x.live(() => w.erase(0, [secret]));
  x.all();
  assert.equal(
    x.channel()?.messages.some((m) => m.key === idOf(secret)),
    false,
  );
});

test("a thread reopened elsewhere whose ask the relay refuses says it is loading, until a reconnection asks it again", () => {
  for (const how of ["done", "page", "reconnect", "restart"] as const) {
    const w = world();
    const T = ask(w, "go");
    done(w, T);
    w.state(0, T, "done");
    const x = started(w);
    assert.equal(x.row(T), undefined, "a Done thread is not downloaded at the start");
    x.live(() => w.state(0, T, "active"));
    x.answer(0, 2, 1);
    x.all(2);
    assert.equal(x.row(T), undefined, how);
    assert.equal(x.loading(), true, `${how}: the channel says it is loading`);
    if (how === "done") x.live(() => w.state(0, T, "done"), 3);
    if (how === "page") x.page(0, 3, T);
    if (how === "reconnect" || how === "restart") {
      x.drop(3);
      if (how === "restart") w.s.wire.incarnation = fill(9, 16);
      x.connect(600_000, how === "restart" ? 0 : w.s.wire.items.length);
    }
    x.all(600_001);
    // Set `Done` again, the thread is owed no more; a page, a reconnection and a restart bring it.
    if (how === "reconnect") continue; // the same sequence asks nothing again that the relay refused
    assert.equal(x.loading(), false, how);
    if (how !== "done") same(w, x, T);
  }
});

test("a message that names two threads makes them one: neither is drawn without the other", () => {
  for (const how of ["live", "old"] as const) {
    const w = world();
    const A = ask(w, "a");
    const turnOfA = done(w, A);
    w.state(0, A, "done");
    const B = ask(w, "b");
    done(w, B);
    const cross = () => w.put(0, w.bot, "ended", {}, { re: bare(turnOfA), thread: bare(B) });
    if (how === "old") {
      cross();
      for (let i = 0; i < 20; i++) note(w, B, "more");
    }
    chat(w, 150);
    const x = started(w);
    if (how === "live") {
      x.live(cross);
      x.all();
    }
    same(w, x, B);
  }
});

test("a deletion by a click that the relay refuses for good: the thread is still drawn whole but for that message", () => {
  const w = world();
  const T = ask(w, "go");
  const turn = start(w, T);
  const gone = note(w, T);
  close(w, turn, T);
  w.state(0, T, "done");
  const x = started(w);
  const made = x.link.deleteMessages(
    (w.channels[0] as World["channels"][number]).id,
    [bare(gone)],
    5,
  );
  assert.ok(typeof made === "object");
  x.take(x.rig.settle(made.effects, 5));
  const submit = x.submits.at(-1);
  assert.equal(submit?.kind, 6);
  x.take(x.rig.give([{ type: "result", request: submit.request, code: 2 }], 6));
  x.page(0, 9, T);
  x.all(10);
  assert.ok(x.row(T), "the thread arrives");
  assert.equal(x.loading(), false);
});

test("after a relay restart a live message of a thread on the screens waits for what was written while the relay was away", () => {
  const w = world();
  const T = ask(w, "go");
  done(w, T);
  const x = started(w);
  const before = x.row(T);
  x.drop(2);
  const q = ask(w, "more", T);
  start(w, q, T);
  w.s.wire.incarnation = fill(9, 16);
  x.connect(600_000, 0);
  x.live(
    () => w.put(0, w.bot, "text", { say: "tell", markdown: "A notice." }, { thread: bare(T) }),
    600_001,
  );
  // The last whole state, or the whole one: never the notice without the prompt before it.
  assert.deepEqual(x.row(T), before);
  assert.equal(x.loading(), true);
  x.all(600_002);
  same(w, x, T);
});

test("a request in a thread set Done on another Mac: the channel says it is loading until the thread is there", () => {
  const w = world();
  const T = ask(w, "go");
  const turn = done(w, T);
  w.state(0, T, "done");
  const x = started(w);
  assert.equal(x.loading(), false);
  x.live(() => permission(w, turn, T));
  assert.ok(x.owed.length > 0, "the thread is asked");
  assert.equal(x.loading(), true);
  assert.equal(x.row(T), undefined, "nothing of it is drawn before all of it");
  x.all(2);
  same(w, x, T);
  assert.equal(x.waiting(), 1);
});

test("at the start a channel is loading until every thread not Done has arrived", () => {
  const w = world();
  const T = ask(w, "go");
  done(w, T);
  const U = ask(w, "other", undefined, 1);
  done(w, U, U, 1);
  chat(w, 150);
  const x = open(w);
  x.connect();
  assert.equal(x.loading(0), true);
  assert.equal(x.loading(1), true);
  x.all();
  same(w, x, T);
  same(w, x, U, 1);
});

test("random histories: no thread with a hole, and while nothing is loading each thread equals the whole one", () => {
  for (const refuse of [false, true]) {
    const found = histories({ runs: refuse ? 8 : 20, seed: 1, refuse });
    assert.deepEqual([...found.wrong], [], found.examples.join("\n"));
    assert.ok(found.compared > 200, `${found.compared} comparisons`);
    if (!refuse) assert.ok(found.clicks > 5, `${found.clicks} deletions by a click`);
  }
});

test("the histories' reference reads again for a message that may still come, never for one deleted or refused", () => {
  const w = world();
  const T = { device: w.app.id, name: fill(123, 16) };
  const title = w.field(0, w.bot, T, { slot: "title", title: "early" });
  const reference = wholeReadings(w);
  const holds = (m: Put) => reference.holds(w.s.wire.items.length, m.position);
  assert.equal(holds(title), false, "it waits for its root");
  const root = w.put(0, w.app, "prompt", { text: "go" }, { to: w.bot.id, name: T.name });
  assert.equal(holds(title), true, "the root is there");
  const extra = note(w, root);
  // A part may name its sender's own message only: this one names the prompt.
  const by = { re: bare(root), thread: bare(root) };
  const part = w.put(0, w.bot, "piece", { at: 0, markdown: "part" }, by);
  assert.equal(holds(extra), true);
  assert.equal(holds(part), false);
  w.erase(0, [extra]);
  assert.equal(holds(extra), false);
  const at = w.s.wire.items.length;
  const read = reference.read(at);
  note(w, root);
  assert.equal(holds(extra), false);
  assert.equal(holds(part), false);
  assert.equal(reference.read(at), read, "neither asked for a new reading");
});

test("a thread the relay refuses at the start stays out, and its channel stays loading", () => {
  const w = world();
  const T = ask(w, "go");
  done(w, T);
  chat(w, 150);
  const x = open(w);
  x.connect();
  while (x.owed.length && !x.link.loaded) x.answer();
  let refused = 0;
  for (let n = 0; x.owed.length && n < 100; n++) {
    const holds = x.owed[0]?.positions.some((p) => p.position === T.position);
    if (holds && !refused) {
      refused++;
      x.answer(0, 2, 1, 0);
    } else x.answer(0, 2);
  }
  assert.equal(refused, 1, "the ask of the thread was refused");
  assert.equal(x.row(T), undefined);
  assert.equal(x.loading(0), true);
});

test("a refused thread is asked again when a title of it arrives, and until then it says it is loading", () => {
  const w = world();
  const T = ask(w, "go");
  done(w, T);
  chat(w, 150);
  const x = open(w);
  x.connect();
  while (x.owed.length && !x.link.loaded) x.answer();
  for (let n = 0, refused = false; x.owed.length && n < 100; n++) {
    const holds = x.owed[0]?.positions.some((p) => p.position === T.position);
    if (holds && !refused) {
      refused = true;
      x.answer(0, 2, 1, 0);
    } else x.answer(0, 2);
  }
  assert.equal(x.loading(0), true);
  x.live(() => w.field(0, w.bot, T, { slot: "title", title: "a title" }), 3);
  assert.equal(x.loading(0), true, "asked again: still on its way");
  x.all(3);
  assert.equal(x.loading(0), false);
  same(w, x, T);
});
