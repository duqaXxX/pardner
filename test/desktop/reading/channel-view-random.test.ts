/**
 * Random histories of two channels and random acts of the screens over a channel's two readings (channel view paging design, section 11):
 * what a column draws against the whole history, that a return asks no page and drops nothing, that a board visit keeps the rows and that
 * an untick leaves no `Done` thread at rest. `PARDNER_SEEDS` and `PARDNER_SEEDS_FROM` widen the run. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { fill } from "../../relay/world.ts";
import { random } from "../../support/random.ts";
import { open, type Screens, session, settle, text } from "./channel-view-rig.ts";
import { bare, type Put, type World, world } from "./whole-threads-world.ts";

const FROM = Number(process.env.PARDNER_SEEDS_FROM ?? 1);
const SEEDS = Number(process.env.PARDNER_SEEDS ?? 6);

interface Thread {
  p: Put;
  state: "done" | "active";
  /** A thread whose prompt nothing answers: held and drawn whatever its state. */
  runs?: true;
}

/** A history of two channels, what of it a column should draw, and the screens on it. */
async function begin(seed: number) {
  const r = random(seed);
  const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(r() * list.length)];
  const w: World = world();
  const truth = [0, 1].map(() => ({ texts: [] as Put[], threads: [] as Thread[] }));
  const of = (c: number) => truth[c] as (typeof truth)[number];
  const write = (c: number) => {
    const x = r();
    if (x < 0.35) return void of(c).texts.push(text(w, c));
    if (x < 0.5) {
      // A thread between people: its root has no `to`.
      const root = text(w, c);
      of(c).texts.push(root);
      for (let i = Math.floor(r() * 8); i > 0; i--)
        w.put(c, w.app, "text", { say: "tell", markdown: "reply" }, { thread: bare(root) });
      return;
    }
    const runs = r() < 0.05;
    const state = r() < 0.7 ? "done" : "active";
    let p: Put;
    if (runs) {
      p = w.put(c, w.app, "prompt", { text: "do" }, { to: w.bot.id });
      w.put(c, w.bot, "started", {}, { re: bare(p), thread: bare(p) });
      if (state === "done") w.state(c, bare(p), "done");
    } else p = session(w, c, Math.floor(r() * 6), state === "done" ? "done" : undefined);
    of(c).threads.push({ p, state, ...(runs && { runs }) });
  };
  for (let n = 40 + Math.floor(r() * 260); n > 0; n--) write(0);
  for (let n = 10; n > 0; n--) write(1);
  const a: Screens = open(w);
  await a.start();
  const ticked = [false, false];
  const trail: string[] = [];
  const at = { shown: 0, now: 1 };
  const done = (c: number) => ticked[c] as boolean;
  const want = (c: number) =>
    [
      ...of(c).texts.map((t) => t.position),
      ...of(c)
        .threads.filter((t) => done(c) || t.runs || t.state !== "done")
        .map((t) => t.p.position),
    ].sort((x, y) => x - y);
  const say = (what: string) => `${what}; seed ${seed}: ${trail.join(" ")}`;
  /** The column shown draws the whole history's rows from its floor up, and the floor it noted is the link's. */
  const check = () => {
    const c = at.shown;
    const view = a.viewId(c, done(c));
    const rows = a.rows(c, done(c));
    const all = want(c);
    const history = a.history();
    const floor = history.done.has(view) ? 0 : (history.floors.get(view) ?? 0);
    const lost = all.filter((p) => p >= floor && !rows.includes(p));
    const extra = rows.filter((p) => !all.includes(p));
    assert.ok(
      !lost.length && !extra.length,
      say(`lost ${lost.length}, extra ${extra.length}, floor ${floor}`),
    );
    assert.ok(history.opened.has(view) || history.done.has(view), say("V4: no go of the column"));
    const link = a.x.link.floor(
      (w.channels[c] as World["channels"][number]).id,
      undefined,
      done(c) ? undefined : true,
    );
    if (history.floors.get(view) !== undefined && !history.done.has(view))
      assert.equal(history.floors.get(view), link, say("V5: the floor noted"));
  };
  /** The `Done` threads at rest of channel `c` still in memory, the panel's apart. */
  const kept = (c: number, panel?: Thread) => {
    const atRest = of(c)
      .threads.filter((t) => t.state === "done" && !t.runs && t !== panel)
      .map((t) => t.p.position);
    return a.timeline(c).filter((p) => atRest.includes(p)).length;
  };
  const restart = (incarnation: number, offline: () => void) => {
    at.now += 600_000;
    a.x.drop(at.now);
    offline();
    w.s.wire.incarnation = fill(incarnation, 16);
    at.now += 600_000;
    a.x.connect(at.now, 0);
  };
  const scroll = async () => {
    a.pages.scrolledToTop({ channel: a.c(at.shown) });
    await settle();
    a.pages.leftTop({ channel: a.c(at.shown) });
  };
  /** Every reading of both channels read to its first message draws the whole history. */
  const wholeHistory = async () => {
    a.pages.open(undefined);
    await settle();
    for (const c of [0, 1])
      for (const t of [false, true]) {
        ticked[c] = t;
        at.shown = c;
        await a.show(c, t);
        for (let i = 0; i < 60 && !a.history().done.has(a.viewId(c, t)); i++) await scroll();
        assert.deepEqual(a.rows(c, t), want(c), say(`channel ${c}, Done ${t}`));
      }
  };
  return {
    r,
    pick,
    w,
    a,
    of,
    at,
    ticked,
    done,
    trail,
    say,
    write,
    check,
    kept,
    restart,
    scroll,
    wholeHistory,
  };
}

/** One act after the other, each answered before the next. */
async function inTurn(seed: number): Promise<void> {
  const h = await begin(seed);
  const { r, pick, w, a, of, at, ticked, done, trail, say, write } = h;
  let panel: Thread | undefined;
  const show = async (c: number) => {
    at.shown = c;
    await a.show(c, done(c));
  };
  const state = () => {
    const c = Math.floor(r() * 2);
    const t = pick(of(c).threads);
    if (!t) return;
    t.state = t.state === "done" ? "active" : "done";
    a.x.live(() => w.state(c, bare(t.p), t.state), at.now);
  };
  const reply = () => {
    const c = Math.floor(r() * 2);
    const t = pick(of(c).threads.filter((x) => !x.runs));
    if (!t) return;
    a.x.live(() => {
      const thread = bare(t.p);
      const asked = w.put(c, w.app, "prompt", { text: "more" }, { to: w.bot.id, thread });
      const turn = bare(w.put(c, w.bot, "started", {}, { re: bare(asked), thread }));
      w.put(c, w.bot, "closing", { texts: ["done"] }, { re: turn, thread });
    }, at.now);
  };
  const erase = () => {
    const c = Math.floor(r() * 2);
    const texts = r() < 0.5;
    const list: (Put | Thread)[] = texts ? of(c).texts : of(c).threads;
    const [gone] = list.splice(Math.floor(r() * list.length), 1);
    if (!gone) return;
    if (panel === gone) {
      a.pages.open(undefined);
      panel = undefined;
    }
    a.x.live(() => w.erase(c, [bare("p" in gone ? gone.p : gone)]), at.now);
  };
  await show(0);
  trail.push("open");
  h.check();
  const ACTS = [
    ...["write", "write", "state", "switch", "round", "tick", "tick", "scroll"],
    ...["panel", "board", "restart", "restarts", "erase", "search", "reply"],
  ];
  for (let n = 0; n < 25; n++) {
    const act = pick(ACTS) as string;
    trail.push(act);
    const c = at.shown;
    if (act === "write") a.x.live(() => write(Math.floor(r() * 2)), at.now);
    if (act === "state") state();
    if (act === "reply") reply();
    if (act === "erase") erase();
    if (!act.startsWith("restart")) {
      a.x.all(at.now);
      await settle();
    }
    if (act === "switch") await show(1 - c);
    if (act === "round") {
      const before = a.rows(c, done(c));
      await show(1 - c);
      await show(c);
      const once = a.rows(c, done(c));
      assert.ok(
        before.every((p) => once.includes(p)),
        say("V2: a row went at the return"),
      );
      a.reset();
      await show(1 - c);
      await show(c);
      assert.equal(a.step.asked, 0, say("V3: a return asks"));
      assert.equal(a.step.dropped, 0, say("V2: a leave drops"));
    }
    if (act === "tick") {
      ticked[c] = !done(c);
      await show(c);
      if (!done(c)) assert.equal(h.kept(c, panel), 0, say("V2: Done held after the untick"));
    }
    if (act === "scroll") await h.scroll();
    if (act === "panel") {
      a.pages.open(undefined);
      await settle();
      panel = undefined;
      const t = pick(of(c).threads.filter((x) => a.timeline(c).includes(x.p.position)));
      if (t) {
        a.pages.open({ channel: a.c(c), thread: a.key(t.p) });
        await settle();
        if (r() < 0.6) panel = t;
        else {
          a.pages.open(undefined);
          await settle();
        }
      }
    }
    if (act === "search") {
      const t = pick([...of(c).texts, ...of(c).threads.map((x) => x.p)]);
      if (t) {
        await a.pages.loadChannel(a.c(c), () => a.timeline(c).includes(t.position));
        await settle();
        assert.ok(a.timeline(c).includes(t.position), say("V6: the result is not held"));
      }
    }
    if (act === "board") {
      const before = a.rows(c, done(c));
      await a.board([0, 1], r() < 0.5 ? 0 : undefined, r() < 0.5 ? 20 : 0);
      const to = Math.floor(r() * 2);
      await show(to);
      if (to !== c) await show(c);
      const after = a.rows(c, done(c));
      assert.ok(
        before.every((p) => after.includes(p)),
        say("V2: a row went with the board"),
      );
    }
    if (act.startsWith("restart")) {
      // The first of two restarts is cut before its start set is answered.
      if (act === "restarts") {
        h.restart(50 + 3 * n, () => write(at.shown));
        if (a.x.owed.length) a.x.answer(0, at.now);
        await settle();
      }
      h.restart(51 + 3 * n, () => write(at.shown));
      await a.finish(at.now);
    }
    await settle();
    h.check();
  }
  await h.wholeHistory();
}

/** Acts that follow one another with answers still on their way. */
async function racing(seed: number): Promise<void> {
  const h = await begin(seed);
  const { r, pick, a, of, at, ticked, done, trail, say, write } = h;
  const wait = async () => {
    for (let i = Math.floor(r() * 14); i > 0; i--) await turn();
  };
  const show = () => a.pages.show(a.c(at.shown), done(at.shown));
  await a.show(0);
  trail.push("open");
  h.check();
  const ACTS = ["switch", "tick", "tick", "scroll", "panel", "board", "search", "write", "restart"];
  for (let n = 0; n < 12; n++) {
    for (let k = 1 + Math.floor(r() * 6); k > 0; k--) {
      const act = pick(ACTS) as string;
      trail.push(act);
      const c = at.shown;
      if (act === "switch") {
        at.shown = 1 - c;
        show();
      }
      if (act === "tick") {
        ticked[c] = !done(c);
        show();
      }
      if (act === "scroll") {
        a.pages.scrolledToTop({ channel: a.c(c) });
        await wait();
        a.pages.leftTop({ channel: a.c(c) });
      }
      if (act === "panel") {
        const t = pick(of(c).threads);
        if (t) {
          a.pages.open({ channel: a.c(c), thread: a.key(t.p) });
          await wait();
          a.pages.open(undefined);
        }
      }
      if (act === "search") {
        const t = pick(of(c).threads);
        if (t) void a.pages.loadChannel(a.c(c), () => a.timeline(c).includes(t.p.position));
      }
      if (act === "board") {
        const horizon = r() < 0.5 ? a.c(0) : undefined;
        a.pages.setBoard(() => ({
          channels: [a.c(0), a.c(1)],
          shownDone: 0,
          horizonChannel: horizon,
        }));
        a.pages.wantDone(r() < 0.5 ? 20 : 0);
        a.pages.showBoard();
        await wait();
        a.pages.setBoard(undefined);
        show();
      }
      if (act === "write") a.x.live(() => write(Math.floor(r() * 2)), at.now);
      if (act === "restart") {
        h.restart(50 + 10 * n + k, () => {
          if (r() < 0.7) write(at.shown);
        });
        if (r() < 0.6) a.x.all(at.now);
      }
      await wait();
    }
    trail.push("|");
    await a.finish(at.now);
    h.check();
  }
  // The last word is an untick: nothing `Done` at rest is left of what the column read, whatever was on its way.
  for (const c of [0, 1]) {
    at.shown = c;
    for (const t of [true, false]) {
      ticked[c] = t;
      await a.show(c, t);
    }
    assert.equal(h.kept(c), 0, say("V2 after the race"));
  }
  await h.wholeHistory();
}

for (let seed = FROM; seed < FROM + SEEDS; seed++) {
  test(`the acts in turn, seed ${seed}`, () => inTurn(seed));
  test(`the acts racing the answers, seed ${seed}`, () => racing(seed));
}
