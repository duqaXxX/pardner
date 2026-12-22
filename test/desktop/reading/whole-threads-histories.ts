/**
 * Histories nobody chose, over two channels: pages, drops, deletions by another device and by a click, keys that arrive later, lost
 * connections, relay restarts, refusals, messages that name two threads and answers placed before their prompt (whole-threads design 11).
 * After every step:
 *   1. a thread on the screens has every message of it up to the newest one shown;
 *   2. while the link does not say `coming`, each thread it shows, every open thread, the channel's list and the waiting total equal a
 *      whole reading's (on a sample of the steps);
 *   3. nothing is loading while nothing is asked.
 */
import { toHex } from "../../../src/protocol/bytes.ts";
import { decodeMessage, type Reference } from "../../../src/protocol/messages.ts";
import { fill } from "../../relay/world.ts";
import {
  ANSWER,
  appScreens,
  bare,
  CUT,
  EDIT,
  idOf,
  PART,
  PROMPT,
  type Put,
  REPLY,
  REQUEST,
  type Screens,
  START,
  stableOf,
  type World,
  wholeOf,
  world,
} from "./whole-threads-world.ts";

/** A seeded generator (mulberry32): the histories of a seed are the same on every machine. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Told {
  c: number;
  root: Put;
  refs: Put[];
  begun?: true;
  todo: (() => void)[];
}

/** One history: the world, and what writes one more message of it. */
function history(w: World, r: () => number, tidy: boolean) {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
  const threads: Told[] = [];
  const late: (() => void)[] = [];
  const open = (c: number): Told => {
    const root = w.put(c, w.app, PROMPT, { text: "go" }, { to: w.bot.id });
    const thread = { c, root, refs: [root], todo: [] };
    threads.push(thread);
    return thread;
  };
  /** The next message of a turn of `t`, in the order the bot writes them. */
  const turn = (t: Told): void => {
    const next = t.todo.shift();
    if (next) {
      next();
      return;
    }
    const { c } = t;
    const thread = bare(t.root);
    const first = !t.begun;
    const prompt = first
      ? t.root
      : w.put(c, w.app, PROMPT, { text: "more" }, { to: w.bot.id, thread });
    t.begun = true;
    const by = { re: bare(prompt), thread };
    const then = (write: () => void) => t.todo.push(write);
    then(() => w.put(c, w.bot, START, {}, by));
    if (first) then(() => w.field(c, w.bot, t.root, { slot: "title", title: "A title" }));
    for (let n = Math.floor(r() * 10); n > 0; n--)
      then(() =>
        r() < 0.3
          ? w.put(c, w.bot, PART, { markdown: "part" }, by)
          : w.put(c, w.bot, 1, { say: "tell", markdown: "x" }, by),
      );
    if (r() < 0.6) {
      let asked: Put | undefined;
      then(() => {
        asked = w.put(c, w.bot, REQUEST, { title: "Allow?", request: { type: "permission" } }, by);
      });
      if (r() < 0.9)
        then(() => {
          if (!asked) return;
          const re = bare(asked);
          w.put(c, w.app, REPLY, { allow: true }, { re, thread, to: w.bot.id });
          t.todo.unshift(() => w.put(c, w.bot, EDIT, { answered: true }, { re, thread }));
        });
    }
    if (r() < 0.4) then(() => t.refs.push(w.put(c, w.app, 1, { markdown: "a note" }, { thread })));
    then(() => w.put(c, w.bot, ANSWER, { markdown: "Done." }, by));
    if (r() < 0.5) then(() => w.put(c, w.bot, 1, { say: "turn-end", markdown: "4s" }, by));
    if (r() < 0.4) then(() => w.put(c, w.bot, 1, { say: "next", next: "And?" }, { thread }));
    if (r() < 0.5) then(() => w.state(c, t.root, "done"));
    t.todo.shift()?.();
  };
  /** An answer, then the prompt it names: no order is promised between two senders. */
  const reversed = (c: number): (() => void) => {
    const name = fill(100 + Math.floor(r() * 150), 16);
    name.set([w.s.wire.items.length >> 8, w.s.wire.items.length & 255]);
    const root = { device: w.app.id, name };
    w.put(c, w.bot, ANSWER, { markdown: "Early." }, { re: root, thread: root });
    return () => {
      const at = w.put(c, w.app, PROMPT, { text: "late" }, { to: w.bot.id, name });
      threads.push({ c, root: at, refs: [at], todo: [] });
    };
  };
  /** One more message of some thread, as a bot or the owner may write it. */
  return function grow(): void {
    const c = r() < 0.7 ? 0 : 1;
    if (late.length && r() < 0.3) {
      late.shift()?.();
      return;
    }
    if (r() < 0.01) {
      late.push(reversed(c));
      return;
    }
    if (threads.length && r() < 0.05) {
      const t = pick(threads.slice(-8));
      w.erase(t.c, [pick(t.refs.length > 1 ? t.refs.slice(1) : t.refs)]);
      return;
    }
    if (tidy) {
      // An old thread, closed and not held, is written in again.
      if (threads.length && r() < 0.95) {
        turn(pick(r() < 0.5 ? threads : threads.slice(-8)));
        return;
      }
      open(c);
      return;
    }
    if (!threads.length || r() < 0.08) {
      open(c);
      return;
    }
    const t = pick(threads.slice(-6));
    const thread = bare(t.root);
    const at = t.c;
    const re = bare(r() < 0.5 ? t.root : pick(t.refs));
    const by = { re, thread };
    const what = r();
    if (what < 0.12)
      t.refs.push(w.put(at, w.app, PROMPT, { text: "more" }, { to: w.bot.id, thread }));
    else if (what < 0.22) w.put(at, w.bot, START, {}, by);
    else if (what < 0.37) {
      const markdown = pick(["Done.", "", "More."]);
      w.put(at, w.bot, ANSWER, { markdown }, { re, ...(r() < 0.9 && { thread }) });
    } else if (what < 0.41) w.put(at, w.bot, CUT, {}, by);
    else if (what < 0.5) w.put(at, w.bot, PART, { markdown: "part" }, by);
    else if (what < 0.65) t.refs.push(w.put(at, w.bot, 1, { say: "tell", markdown: "x" }, by));
    else if (what < 0.7) w.put(at, w.bot, 1, { say: "next", next: "And?" }, { thread });
    else if (what < 0.75)
      t.refs.push(
        w.put(at, w.bot, REQUEST, { title: "Allow?", request: { type: "permission" } }, by),
      );
    else if (what < 0.85)
      w.put(at, w.bot, EDIT, { answered: true }, { re: bare(pick(t.refs)), thread });
    else if (what < 0.9) w.field(at, w.bot, t.root, { slot: "title", title: "Another title" });
    else if (what < 0.97)
      w.state(at, t.root, pick(["done", "done", "active", "verify", "publish"] as const));
    else if (what < 0.98) {
      // A message that names two threads of one channel.
      const other = pick(threads.filter((o) => o.c === at));
      w.put(at, w.bot, pick([START, ANSWER, CUT]), {}, { re: bare(pick(other.refs)), thread });
    } else if (what < 0.985) w.erase(at, [pick(t.refs)]);
    else for (let i = 0; i < 40; i++) w.put(at, w.app, 1, { markdown: "chat" });
  };
}

interface Header {
  position: number;
  own: string;
  links: string[];
  root: boolean;
  thread: string | undefined;
  re: string | undefined;
}

export interface Options {
  runs: number;
  seed: number;
  refuse?: boolean;
}

export interface Result {
  checks: number;
  compared: number;
  clicks: number;
  /** Each thing found wrong, with the runs of it. */
  wrong: Map<string, number>;
  examples: string[];
}

export function histories({ runs, seed, refuse = false }: Options): Result {
  const result: Result = { checks: 0, compared: 0, clicks: 0, wrong: new Map(), examples: [] };
  for (let run = 0; run < runs; run++) one(seed * 100_003 + run, run, refuse, result);
  return result;
}

function one(seed: number, run: number, refuse: boolean, result: Result): void {
  const r = random(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T;
  const w = world();
  const tidy = run % 2 === 1; // every other run: turns as the bot writes them, and threads the owner closes
  const grow = history(w, r, tidy);
  const size = Math.floor(r() * (tidy ? 500 : 220));
  const lockAt = run % 4 === 0 ? Math.floor(r() * size) : -1;
  for (let i = 0; i < size; i++) {
    if (i === lockAt) w.lock();
    grow();
  }

  const x: Screens = appScreens(w);
  const log: string[] = [];
  let broken = false;
  const wrong = (what: string) => {
    broken = true;
    result.wrong.set(what, (result.wrong.get(what) ?? 0) + 1);
    if (result.examples.length < 6)
      result.examples.push(`run ${run}: ${what} after ${log.slice(-6).join(", ")}`);
  };

  let given = w.s.wire.items.length; // what of the sequence the app's connection has
  let connected = true;
  let now = 0;
  let incarnation = 8;

  const headers: Header[][] = [[], []];
  let decoded = 0;
  const heads = () => {
    for (; decoded < given; decoded++) {
      const it = w.s.wire.items[decoded];
      if (it?.kind !== 4) continue;
      const m = decodeMessage(it.signed);
      if (!m.ok) continue;
      const h = m.value.header;
      const c = w.channels.findIndex((ch) => toHex(ch.id) === toHex(h.channel));
      if (c < 0) continue;
      const key = (x: Reference | undefined) => x && idOf(x);
      const [thread, re] = [key(h.thread), key(h.re)];
      headers[c]?.push({
        position: decoded,
        own: idOf({ device: h.sender, name: h.name }),
        links: [thread, re].filter((l) => l !== undefined),
        root: !h.thread && !h.re,
        thread,
        re,
      });
    }
    return headers;
  };
  let full: ReturnType<typeof wholeOf> | undefined;
  let fullAt = "";
  const whole = () => {
    const at = `${given} ${w.s.wire.seals.length}`;
    if (at !== fullAt) [full, fullAt] = [wholeOf(w, given), at];
    return full as ReturnType<typeof wholeOf>;
  };

  /** A thread on the screens has every message of it up to the newest one shown. */
  const holes = (c: number): boolean => {
    const all = heads()[c] as Header[];
    const up = new Map<string, string>();
    const top = (key: string): string => {
      let at = key;
      for (let next = up.get(at); next !== undefined; next = up.get(at)) at = next;
      return at;
    };
    // Threads as linked by what is on the screens: a message waiting to join two of them has not joined them yet.
    const told = all.filter((h) => x.told.has(h.position));
    for (const h of told)
      for (const link of h.links) if (top(link) !== top(h.own)) up.set(top(h.own), top(link));
    const newest = new Map<string, number>();
    for (const h of told)
      newest.set(top(h.own), Math.max(h.position, newest.get(top(h.own)) ?? -1));
    const drawn = new Set(told.filter((h) => h.root).map((h) => top(h.own)));
    for (const h of all) {
      if (x.told.has(h.position)) continue;
      const at = [h.own, ...h.links].find((l) => drawn.has(top(l)));
      if (at === undefined || h.position > (newest.get(top(at)) as number)) continue;
      if (!whole().positions.has(h.position)) continue;
      // Two threads on the screens joined only by the one still on its way are whole as they were.
      if (h.thread && h.re && top(h.thread) !== top(h.re) && x.loading(c)) continue;
      return true;
    }
    return false;
  };

  const differs = (c: number): string | undefined => {
    const [app, all] = [x.channel(c), whole().channel(c)];
    for (const [key, thread] of app?.threads ?? []) {
      if (!thread.root) continue;
      if (stableOf(thread) !== stableOf(all?.threads.get(key)))
        return "not loading, and a thread differs from the whole one";
    }
    for (const [key, thread] of all?.threads ?? [])
      if (
        thread.root &&
        thread.bot !== undefined &&
        thread.state !== "done" &&
        !app?.threads.get(key)?.root
      )
        return "not loading, and an open thread is missing";
    const listed = new Set(all?.timeline);
    if (app?.timeline.some((p) => !listed.has(p)))
      return "not loading, and the channel lists a message the whole reading does not";
  };

  const check = (sure = false) => {
    if (broken) return;
    result.checks++;
    for (const c of [0, 1]) if (holes(c)) return wrong("a thread on the screens has a hole");
    if (!connected || (!sure && r() > 0.2)) return;
    for (const c of [0, 1]) {
      if (x.loading(c)) continue;
      result.compared++;
      const why = differs(c);
      if (why) return wrong(why);
    }
    // A thread the relay refused is out for good: with refusals the total is not the whole one.
    if (!refuse && !x.loading(0) && !x.loading(1) && x.waiting() !== whole().waiting())
      wrong("not loading, and the waiting total differs");
  };

  const answer = (i: number) => {
    const g = x.owed[i];
    if (!g) return;
    const code = refuse && r() < 0.1 ? 1 : 0;
    log.push(code ? "refusal" : "answer");
    x.answer(i, now, code, Math.floor(r() * g.positions.length));
  };

  x.connect();
  check();
  const steps = 60 + Math.floor(r() * 60);
  for (let i = 0; i < steps && !broken; i++) {
    now += 1;
    const what = r();
    if (!connected) {
      // Back, on the same sequence or on a restarted relay.
      now += 600_000;
      const restart = r() < 0.5;
      if (restart) w.s.wire.incarnation = fill(++incarnation, 16);
      log.push(restart ? "relay restart" : "reconnect");
      const from = given;
      given = w.s.wire.items.length;
      x.owed = [];
      x.connect(now, restart ? 0 : from);
      connected = true;
    } else if (w.locked && x.link.loaded && what < 0.02) {
      log.push("the key arrives");
      w.unlock();
      x.drop(now);
      now += 600_000;
      given = w.s.wire.items.length;
      x.connect(now, given);
    } else if (x.owed.length && what < 0.5) {
      answer(Math.floor(r() * x.owed.length));
    } else if (what < 0.68) {
      log.push("live");
      x.live(() => {
        for (let n = r() < 0.2 ? 6 : 1; n > 0; n--) grow();
        given = w.s.wire.items.length;
      }, now);
    } else if (what < 0.8) {
      const c = r() < 0.7 ? 0 : 1;
      log.push("page");
      x.page(c, now);
    } else if (what < 0.9) {
      log.push("drop");
      x.drops(r() < 0.7 ? 0 : 1, Math.floor(r() * given));
    } else if (what < 0.93) {
      if (x.link.loaded) click();
    } else {
      log.push("connection lost");
      x.drop(now);
      connected = false;
      for (let n = Math.floor(r() * 8); n > 0; n--) grow();
    }
    if (!refuse && connected && x.link.loaded && !x.owed.length && (x.loading(0) || x.loading(1)))
      wrong("nothing is asked, and still loading");
    check(tidy && log.at(-1) === "live");
  }

  /** The owner deletes by a click: held by this app, then placed by the relay, with messages that arrive between. */
  function click(): void {
    const c = r() < 0.7 ? 0 : 1;
    const channel = w.channels[c] as World["channels"][number];
    const roots = [...(x.channel(c)?.threads.values() ?? [])].filter((t) => t.root);
    if (!roots.length) return;
    const thread = pick(roots);
    const messages = thread.items.flatMap((it) => (it.item === "message" ? [it] : []));
    const target = (heads()[c] as Header[]).find(
      (h) => h.own === (messages.length && r() < 0.8 ? pick(messages).key : thread.key),
    );
    if (!target || w.erased.has(target.own)) return;
    const item = w.s.wire.items[target.position];
    if (!item) return;
    const m = decodeMessage(item.signed);
    if (!m.ok) return;
    const ref = { device: m.value.header.sender, name: m.value.header.name };
    const made = x.link.deleteMessages(channel.id, [ref], now);
    if (typeof made !== "object") return;
    x.submits = [];
    x.take(x.rig.settle(made.effects, now));
    result.clicks++;
    log.push("click");
    x.live(() => {
      for (let n = Math.floor(r() * 4); n > 0; n--) grow();
      given = w.s.wire.items.length;
    }, now);
    if (x.owed.length && r() < 0.5) answer(0);
    const sub = x.submits.findLast((s) => s.kind === 6);
    if (!sub || w.erased.has(idOf(ref))) {
      // The outbox is busy with another write, or the message went meanwhile: the history ends here.
      broken = true;
      return;
    }
    const at = w.s.wire.items.length;
    w.place({ signed: sub.signed, sig: sub.sig }, ref);
    given = w.s.wire.items.length;
    x.take(
      x.rig.give([{ type: "result", request: sub.request, code: 0 }, ...w.s.wire.push(at)], now),
    );
  }

  // Then every get is answered.
  if (!broken && connected) {
    while (x.owed.length) x.answer(0, now);
    log.push("all answered");
    check(true);
    if (!refuse && !broken && (x.loading(0) || x.loading(1)))
      wrong("everything answered, and still loading");
  }
}
