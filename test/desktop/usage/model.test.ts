/**
 * The refresh of a usage box (usage refresh button design, "App"): which bots a click asks, how long the icon spins, what its tooltip
 * says and which usage a bot's box takes. Over the exchange's rig: the answers are a kind 18's content, as the bot's `usage` word sends it.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Events, Json } from "../../../desktop/host-interface.ts";
import type { Exchange } from "../../../desktop/pages/panels/exchange/exchange.ts";
import { fromHex } from "../../../desktop/pages/shared/reading/ids.ts";
import type { SessionUsage } from "../../../desktop/pages/shared/reading/session-text.ts";
import { createUsageRefresh, NO_ANSWER, REQUEST_MS } from "../../../desktop/pages/usage/model.ts";
import { answerFile, BOT, exchangeRig, fileBytes, PHONE, until } from "../panels/rig.ts";
import { hexOf } from "../reading/fixtures.ts";

const OTHER = hexOf(4, 32);
const BOTH = [BOT, OTHER] as const;
const SERVED = ["files", "updates", "usage"];

/** A kind 18's content, synthetic. */
const content = (at: number, percent = 40) => ({
  at,
  session: { percent, resetsAt: null },
  week: { percent: 24, resetsAt: null },
});

function rig(t: TestContext) {
  const r = exchangeRig(t);
  let light: Events["link:light"] = "connected";
  let present: string[] = [BOT, OTHER];
  const listeners = new Set<() => void>();
  const made: string[] = [];
  const exchange: Pick<Exchange, "panel"> = {
    panel(spec) {
      made.push(spec.word);
      return r.exchange.panel(spec);
    },
  };
  let clock = 0;
  const timers: { fn: () => void; at: number }[] = [];
  const model = createUsageRefresh({
    exchange,
    reading: r.reading,
    link: {
      get: () => ({ light, present }),
      subscribe(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    timers: {
      set: (fn, ms) => {
        const entry = { fn, at: clock + ms };
        timers.push(entry);
        return entry;
      },
      clear: (handle) => {
        const at = timers.indexOf(handle as (typeof timers)[number]);
        if (at >= 0) timers.splice(at, 1);
      },
    },
  });
  t.after(() => model.stop());
  const profile = (bot: string, panels: string[] | undefined) =>
    r.fake.emit("link:reading", {
      is: "profile",
      value: {
        bot: fromHex(bot),
        profile: { name: bot === BOT ? "Mini" : "Studio", ...(panels && { panels }) },
      } as unknown as Json,
    });
  const change = () => {
    for (const listener of [...listeners]) listener();
  };
  /** The requests sent to `bot`, by their number in the rig. */
  const to = (bot: string) =>
    r.sent.flatMap((message, n) => (message.bot === bot && message.panel === "usage" ? [n] : []));
  /** The last request to `bot` answered with `body` as the bot's usage. */
  async function answer(bot: string, body: unknown): Promise<void> {
    const n = to(bot).at(-1) as number;
    r.answers.fetch = [fileBytes(typeof body === "string" ? body : JSON.stringify(body))];
    await r.echo(n);
    r.reply(n, {
      sender: bot,
      content: { markdown: "", panel: "usage" },
      files: [answerFile(0xb1 + n, "usage.json")],
    });
  }
  /** The last request to `bot` refused with `text`. */
  async function refuse(bot: string, text: string): Promise<void> {
    const n = to(bot).at(-1) as number;
    await r.echo(n);
    r.reply(n, { sender: bot, content: { markdown: text, panel: "usage" } });
  }
  profile(BOT, SERVED);
  profile(OTHER, SERVED);
  return {
    r,
    model,
    made,
    profile,
    to,
    answer,
    refuse,
    usages: (told: readonly [string, SessionUsage][] = []) => [
      ...model.usages(new Map(told)).entries(),
    ],
    setLight(next: Events["link:light"]) {
      light = next;
      change();
    },
    setPresent(next: string[]) {
      present = next;
      change();
    },
    advance(ms: number) {
      clock += ms;
      for (const entry of [...timers]) {
        if (entry.at <= clock) {
          timers.splice(timers.indexOf(entry), 1);
          entry.fn();
        }
      }
    },
    timers: () => timers.length,
    /** Waits for the icon of `bots` to stop spinning. */
    settled: (bots: readonly string[] = BOTH) =>
      until(() => !model.icon(bots).spinning, "the icon stops spinning"),
  };
}

test("a click asks each bot of the box that lists `usage` and is online, once, about no channel", async (t) => {
  const m = rig(t);
  assert.deepEqual(m.model.icon(BOTH), { spinning: false, able: true, title: "Refresh usage" });
  m.model.ask(BOTH);
  assert.equal(m.model.icon(BOTH).spinning, true);
  await m.r.requests(2);
  assert.equal(m.to(BOT).length, 1);
  assert.equal(m.to(OTHER).length, 1);
  const sent = m.r.sent[0];
  assert.equal(sent?.text, "/usage");
  assert.equal(sent?.open, true);
  assert.equal("about" in (sent as object), false);
});

test("a bot that does not list the word, or is not online, is not asked", async (t) => {
  const m = rig(t);
  m.profile(OTHER, ["files", "updates"]);
  m.model.ask(BOTH);
  await m.r.requests(1);
  assert.equal(m.to(OTHER).length, 0);
  await m.answer(BOT, content(5));
  await m.settled();
  m.profile(OTHER, SERVED);
  m.setPresent([OTHER]);
  m.model.ask(BOTH);
  await m.r.requests(2);
  assert.equal(m.to(BOT).length, 1);
  assert.equal(m.to(OTHER).length, 1);
});

test("the icon spins until every request has ended", async (t) => {
  const m = rig(t);
  m.model.ask(BOTH);
  await m.r.requests(2);
  await m.answer(BOT, content(5));
  await until(() => m.usages().length === 1, "the first answer is taken");
  assert.equal(m.model.icon(BOTH).spinning, true);
  await m.answer(OTHER, content(6));
  await m.settled();
  assert.deepEqual(m.model.icon(BOTH), { spinning: false, able: true, title: "Refresh usage" });
  assert.equal(m.timers(), 0, "no timer is left");
});

test("a click while the icon spins does nothing, and one after it asks again", async (t) => {
  const m = rig(t);
  m.model.ask(BOTH);
  await m.r.requests(2);
  m.model.ask(BOTH);
  await m.answer(BOT, content(5));
  await until(() => m.usages().length === 1, "the first answer is taken");
  // One request still waits: the bot that has answered is not asked again either.
  m.model.ask(BOTH);
  await m.answer(OTHER, content(6));
  await m.settled();
  assert.equal(m.r.sent.length, 2);
  m.model.ask(BOTH);
  await m.r.requests(4);
});

test("another box's icon neither spins nor is held by this one's requests", async (t) => {
  const m = rig(t);
  m.model.ask([BOT]);
  assert.equal(m.model.icon([OTHER]).spinning, false);
  m.model.ask([OTHER]);
  await m.r.requests(2);
  assert.equal(m.to(OTHER).length, 1);
});

test("a bot's panel is made once, however many clicks ask it", async (t) => {
  const m = rig(t);
  for (let click = 1; click <= 3; click++) {
    m.model.ask([BOT]);
    await m.r.requests(click);
    await m.answer(BOT, content(click));
    await m.settled([BOT]);
  }
  assert.deepEqual(m.made, ["usage"]);
  m.model.icon(BOTH);
  m.usages();
  assert.deepEqual(m.made, ["usage"], "and none by drawing");
});

test("no bot of the box lists the word: the icon is off and asks for an update, online or not", (t) => {
  const m = rig(t);
  m.profile(BOT, ["files"]);
  m.profile(OTHER, undefined);
  const off = { spinning: false, able: false, title: "Update the bot to refresh usage" };
  assert.deepEqual(m.model.icon(BOTH), off);
  m.setPresent([]);
  assert.deepEqual(m.model.icon(BOTH), off);
  m.model.ask(BOTH);
  assert.equal(m.model.icon(BOTH).spinning, false);
  assert.deepEqual(m.made, []);
});

test("a bot lists the word and none that does is online: the icon is off and says the bot is offline", (t) => {
  const m = rig(t);
  const off = { spinning: false, able: false, title: "The bot is offline" };
  m.setPresent([]);
  assert.deepEqual(m.model.icon(BOTH), off);
  m.profile(OTHER, ["files"]);
  m.setPresent([OTHER]);
  assert.deepEqual(m.model.icon(BOTH), off, "an online bot that does not list it is no target");
  m.model.ask(BOTH);
  assert.equal(m.model.icon(BOTH).spinning, false);
  assert.deepEqual(m.made, []);
});

test("the app's own link down turns the icon off with the offline words", (t) => {
  const m = rig(t);
  m.setLight("reconnecting");
  assert.deepEqual(m.model.icon(BOTH), {
    spinning: false,
    able: false,
    title: "The bot is offline",
  });
});

test("a refusal ends the spin and is the tooltip, until the next click", async (t) => {
  const m = rig(t);
  m.model.ask([BOT]);
  await m.r.requests(1);
  await m.refuse(BOT, "pardner is updating. Try again in a moment.");
  await m.settled([BOT]);
  assert.deepEqual(m.model.icon([BOT]), {
    spinning: false,
    able: true,
    title: "pardner is updating. Try again in a moment.",
  });
  m.model.ask([BOT]);
  assert.deepEqual(m.model.icon([BOT]), { spinning: true, able: false, title: "Refresh usage" });
  await m.r.requests(2);
  await m.answer(BOT, content(5));
  await m.settled([BOT]);
  assert.equal(m.model.icon([BOT]).title, "Refresh usage");
});

test("of two sentences the tooltip is the first target's, whichever came first; one bot's answer does not hide the other's", async (t) => {
  const m = rig(t);
  m.model.ask(BOTH);
  await m.r.requests(2);
  await m.refuse(OTHER, "The bot is stopping.");
  await m.refuse(BOT, "The usage could not be read. Try again in a few seconds.");
  await m.settled();
  assert.equal(
    m.model.icon(BOTH).title,
    "The usage could not be read. Try again in a few seconds.",
  );
  m.model.ask(BOTH);
  await m.r.requests(4);
  await m.answer(BOT, content(5));
  await m.refuse(OTHER, "The bot is stopping.");
  await m.settled();
  assert.equal(m.model.icon(BOTH).title, "The bot is stopping.");
});

test("a click drops the sentence of a bot of the box that is no target any more", async (t) => {
  const m = rig(t);
  m.model.ask(BOTH);
  await m.r.requests(2);
  await m.refuse(BOT, "The bot is stopping.");
  await m.answer(OTHER, content(5));
  await m.settled();
  m.setPresent([OTHER]);
  m.model.ask(BOTH);
  await m.r.requests(3);
  await m.answer(OTHER, content(6));
  await m.settled();
  assert.equal(m.model.icon(BOTH).title, "Refresh usage");
});

test("a bot's refusal shows its direction controls as numbers", async (t) => {
  const m = rig(t);
  m.model.ask([BOT]);
  await m.r.requests(1);
  await m.refuse(BOT, "No‮way");
  await m.settled([BOT]);
  assert.equal(m.model.icon([BOT]).title.includes("‮"), false);
  assert.match(m.model.icon([BOT]).title, /202E/);
});

test("a send that fails ends the spin and says so", async (t) => {
  const m = rig(t);
  m.r.answers.send = "refused";
  m.model.ask([BOT]);
  await m.settled([BOT]);
  assert.equal(m.model.icon([BOT]).title, "The request could not be sent.");
  assert.equal(m.timers(), 0);
});

test("a request the exchange does not take ends at once", (t) => {
  const m = rig(t);
  m.r.exchange.stop();
  m.profile(BOT, SERVED);
  m.model.ask([BOT]);
  assert.deepEqual(m.model.icon([BOT]), {
    spinning: false,
    able: true,
    title: "The request could not be sent.",
  });
  assert.equal(m.timers(), 0);
});

test("an answer that does not read ends the spin and says so, and no usage is taken", async (t) => {
  const m = rig(t);
  for (const [click, body] of [
    "not json",
    { at: 5, session: null, week: null },
    { session: { percent: 3, resetsAt: null }, week: null },
  ].entries()) {
    m.model.ask([BOT]);
    await m.r.requests(click + 1);
    await m.answer(BOT, body);
    await m.settled([BOT]);
    assert.equal(m.model.icon([BOT]).title, "The answer of the bot could not be read.");
    assert.deepEqual(m.usages(), []);
  }
});

test("a bot that turns offline while its request waits ends it, and the request is given up", async (t) => {
  const m = rig(t);
  m.model.ask(BOTH);
  await m.r.requests(2);
  m.setPresent([OTHER]);
  assert.equal(m.model.icon(BOTH).spinning, true, "the other bot's request still waits");
  await m.answer(OTHER, content(6));
  await m.settled();
  assert.deepEqual(m.model.icon(BOTH), { spinning: false, able: true, title: NO_ANSWER });
  assert.equal(NO_ANSWER, "The bot did not answer. Try again.");
  const [n] = m.to(BOT);
  await m.r.echo(n as number);
  await until(() => m.r.deleted().has(m.r.ref(n as number).name), "the request is deleted");
});

test("a box whose only bot turns offline stops spinning and says it is offline, and the sentence shows once it is back", async (t) => {
  const m = rig(t);
  m.model.ask([BOT]);
  await m.r.requests(1);
  m.setPresent([]);
  assert.deepEqual(m.model.icon([BOT]), {
    spinning: false,
    able: false,
    title: "The bot is offline",
  });
  m.setPresent([BOT]);
  assert.equal(m.model.icon([BOT]).title, NO_ANSWER);
});

/** A request whose bot has answered, with the fetch of the answer's file held until `release`. */
async function fetching(m: ReturnType<typeof rig>, body: unknown): Promise<() => void> {
  let release = () => {};
  m.r.held.fetch = new Promise<void>((resolve) => {
    release = resolve;
  });
  m.model.ask([BOT]);
  await m.r.requests(1);
  await m.answer(BOT, body);
  await until(() => m.r.calls("fetchFile").length === 1, "the answer's file is asked for");
  return release;
}

test("a bot that turns offline after it answered keeps its request: the numbers are taken once their file comes", async (t) => {
  const m = rig(t);
  const release = await fetching(m, content(5));
  m.setPresent([]);
  assert.deepEqual(m.model.icon([BOT]), {
    spinning: true,
    able: false,
    title: "The bot is offline",
  });
  release();
  await m.settled([BOT]);
  assert.deepEqual(m.usages(), [[BOT, { at: 5, session: { percent: 40 }, week: { percent: 24 } }]]);
  assert.equal(m.timers(), 0);
  m.setPresent([BOT]);
  assert.equal(m.model.icon([BOT]).title, "Refresh usage");
});

test("a bot that turns offline after it answered what does not read ends on the exchange's sentence", async (t) => {
  const m = rig(t);
  const release = await fetching(m, "not json");
  m.setPresent([]);
  release();
  await m.settled([BOT]);
  m.setPresent([BOT]);
  assert.equal(m.model.icon([BOT]).title, "The answer of the bot could not be read.");
});

test("a file that never comes is ended by the request's timer, the bot offline or not", async (t) => {
  const m = rig(t);
  const release = await fetching(m, content(5));
  m.r.answers.fetch = [{ is: "ended" }];
  m.setPresent([]);
  release();
  await until(() => m.r.calls("fetchFile").length > 2, "the exchange asks for the file again");
  m.advance(REQUEST_MS - 1);
  assert.equal(m.model.icon([BOT]).spinning, true);
  m.advance(1);
  assert.equal(m.model.icon([BOT]).spinning, false);
  m.setPresent([BOT]);
  assert.equal(m.model.icon([BOT]).title, NO_ANSWER);
  assert.deepEqual(m.usages(), []);
});

test("a blip of the app's own link does not end a request: the timer does", async (t) => {
  const m = rig(t);
  m.model.ask([BOT]);
  await m.r.requests(1);
  m.setLight("reconnecting");
  assert.equal(m.model.icon([BOT]).spinning, true);
  m.setLight("connected");
  assert.equal(m.model.icon([BOT]).spinning, true);
  m.setLight("reconnecting");
  m.advance(REQUEST_MS);
  assert.equal(m.model.icon([BOT]).spinning, false);
  m.setLight("connected");
  assert.equal(m.model.icon([BOT]).title, NO_ANSWER);
});

test("a request with no answer ends at 120 seconds and not before, and a late answer is not taken", async (t) => {
  const m = rig(t);
  m.model.ask([BOT]);
  await m.r.requests(1);
  assert.equal(REQUEST_MS, 120_000);
  m.advance(REQUEST_MS - 1);
  assert.equal(m.model.icon([BOT]).spinning, true);
  m.advance(1);
  assert.deepEqual(m.model.icon([BOT]), { spinning: false, able: true, title: NO_ANSWER });
  await m.answer(BOT, content(5));
  await until(() => m.r.deleted().size > 0, "the late answer's request is deleted");
  assert.deepEqual(m.usages(), []);
  assert.equal(m.model.icon([BOT]).title, NO_ANSWER);
});

test("a request given up leaves the answer of the one before it in place, and does not take it again", async (t) => {
  const m = rig(t);
  m.model.ask([BOT]);
  await m.r.requests(1);
  await m.answer(BOT, content(5));
  await m.settled([BOT]);
  m.model.ask([BOT]);
  await m.r.requests(2);
  m.advance(REQUEST_MS);
  assert.equal(m.model.icon([BOT]).title, NO_ANSWER);
  assert.deepEqual(m.usages(), [[BOT, { at: 5, session: { percent: 40 }, week: { percent: 24 } }]]);
});

test("a bot's usage is the newer of its answer and its kind 18, by the content's `at`", async (t) => {
  const m = rig(t);
  const told = (at: number): SessionUsage => ({ at, week: { percent: 90 } });
  assert.deepEqual(m.usages([[BOT, told(3)]]), [[BOT, told(3)]]);
  m.model.ask([BOT]);
  await m.r.requests(1);
  await m.answer(BOT, content(5));
  await m.settled([BOT]);
  const answered = { at: 5, session: { percent: 40 }, week: { percent: 24 } };
  assert.deepEqual(m.usages(), [[BOT, answered]], "with no kind 18");
  assert.deepEqual(m.usages([[BOT, told(4)]]), [[BOT, answered]], "over an older one");
  assert.deepEqual(m.usages([[BOT, told(5)]]), [[BOT, told(5)]], "not over the same date");
  assert.deepEqual(m.usages([[BOT, told(6)]]), [[BOT, told(6)]], "not over a newer one");
  assert.deepEqual(
    m.usages([
      [BOT, told(4)],
      [OTHER, told(1)],
      [PHONE, told(2)],
    ]),
    [
      [BOT, answered],
      [OTHER, told(1)],
      [PHONE, told(2)],
    ],
    "the other bots' stay",
  );
});

test("the usages are the same map for the same kind 18s until an answer comes", async (t) => {
  const m = rig(t);
  const told = new Map<string, SessionUsage>();
  m.model.ask([BOT]);
  await m.r.requests(1);
  const before = m.model.usages(told);
  assert.equal(m.model.usages(told), before);
  await m.answer(BOT, content(5));
  await m.settled([BOT]);
  const after = m.model.usages(told);
  assert.notEqual(after, before);
  assert.equal(m.model.usages(told), after);
});

test("a listener hears a click, an answer and a change of the link, and none after it left", async (t) => {
  const m = rig(t);
  let heard = 0;
  let last = m.model.snapshot();
  const off = m.model.subscribe(() => {
    heard += 1;
    assert.notEqual(m.model.snapshot(), last, "the snapshot changed with the news");
    last = m.model.snapshot();
  });
  m.model.ask([BOT]);
  assert.equal(heard, 1);
  await m.r.requests(1);
  await m.answer(BOT, content(5));
  await m.settled([BOT]);
  assert.equal(heard, 2);
  m.setPresent([]);
  assert.equal(heard, 3);
  off();
  m.setPresent([BOT]);
  assert.equal(heard, 3);
});

test("stopped with the pairing, it drops what was answered, its timers and its requests, and asks nothing more", async (t) => {
  const m = rig(t);
  m.model.ask([BOT]);
  await m.r.requests(1);
  await m.answer(BOT, content(5));
  await m.settled([BOT]);
  m.model.ask([OTHER]);
  await m.r.requests(2);
  assert.equal(m.timers(), 1);
  m.model.stop();
  assert.equal(m.timers(), 0);
  assert.deepEqual(m.usages(), []);
  assert.equal(m.model.icon([OTHER]).spinning, false);
  m.model.ask([BOT]);
  assert.equal(m.model.icon([BOT]).spinning, false);
  const [n] = m.to(OTHER);
  await m.r.echo(n as number);
  await until(() => m.r.deleted().has(m.r.ref(n as number).name), "the request is deleted");
});
