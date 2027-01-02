/**
 * The versions the main window reads from its bots (versions and updates design, unit 2): which bots are asked and when, how an
 * update is asked and followed, and what is told of it. Over the exchange's rig: the fake host's router refuses what the real one
 * refuses, and the answers are the bot's `updates.json` and `update.json` as the daemon writes them.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { BotVersion, Events, Json, Versions } from "../../../app/host-interface.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import {
  createUpdates,
  FOLLOW_EVERY_MS,
  FOLLOW_MS,
  STALE_SENTENCE,
} from "../../../app/pages/updates/model.ts";
import { answerFile, BOT, exchangeRig, fileBytes, PANELS, until } from "../panels/rig.ts";

const SERVED = ["files", "updates"];

/** A bot's `updates.json`, synthetic. */
const state = (more: Record<string, unknown> = {}) => ({
  installed: "0.17.0",
  newer: "0.18.0",
  checkedAt: 1_800_000_000,
  checkFailure: null,
  phase: { kind: "idle" },
  blocked: null,
  build: null,
  relays: [{ name: "relay-a", version: "0.17.0" }],
  ...more,
});

function rig(t: TestContext, options: { light?: Events["link:light"]; online?: boolean } = {}) {
  const r = exchangeRig(t);
  let light: Events["link:light"] = options.light ?? "connected";
  let present: string[] | null = options.online === false ? [] : [BOT];
  const listeners = new Set<() => void>();
  let relay: Events["link:relay"]["relay"];
  const world = () => ({ light, present, devices: r.link.get().devices, relay });
  r.link.subscribe(() => {
    for (const listener of listeners) listener();
  });
  const told: Versions[] = [];
  let clock = 0;
  const timers: { fn: () => void; at: number }[] = [];
  const model = createUpdates({
    exchange: r.exchange,
    reading: r.reading,
    link: {
      get: world,
      subscribe(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    publish: (next) => told.push(next),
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
    now: () => clock,
  });
  t.after(() => model.stop());
  const profile = (panels: string[] | undefined, version?: string, build?: string) =>
    r.fake.emit("link:reading", {
      is: "profile",
      value: {
        bot: fromHex(BOT),
        profile: {
          name: "Mini",
          ...(panels && { panels }),
          ...(version && { version }),
          ...(build && { build }),
        },
      } as unknown as Json,
    });
  const change = () => {
    for (const listener of listeners) listener();
  };
  const bot = (): BotVersion => {
    const found = model.get().bots.find((entry) => entry.bot === BOT);
    assert.ok(found, "the bot is listed");
    return found;
  };
  /** Request `n` answered with `body` as the file `name`. */
  async function answer(n: number, body: unknown, name = "updates.json"): Promise<void> {
    r.answers.fetch = [fileBytes(typeof body === "string" ? body : JSON.stringify(body))];
    await r.echo(n);
    r.reply(n, { files: [answerFile(0xb1 + n, name)] });
  }
  return {
    r,
    model,
    told,
    profile,
    bot,
    answer,
    setLight(next: Events["link:light"]) {
      light = next;
      change();
    },
    setPresent(next: string[] | null) {
      present = next;
      change();
    },
    /** What the relay told of itself: its version, or the mark that it reports none. */
    setRelay(next: { version?: string; silent?: true } | undefined) {
      relay = next && { address: "relay.example:8443", key: "04ab", ...next };
      change();
    },
    /** Moves the clock, running each timer that falls due. */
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
  };
}

test("an online bot that names `updates` is asked once, about no channel, and its answer is the state told", async (t) => {
  const m = rig(t);
  m.profile(SERVED, "0.17.0");
  await m.r.requests(1);
  assert.equal(m.r.sent[0]?.panel, "updates");
  assert.equal("about" in (m.r.sent[0] as object), false);
  await m.answer(0, state({ build: "abc1234" }));
  await until(() => m.bot().newer === "0.18.0", "the answer is read");
  assert.deepEqual(
    { ...m.bot(), bot: undefined },
    {
      bot: undefined,
      served: true,
      version: "0.17.0",
      build: "abc1234",
      newer: "0.18.0",
      phase: { kind: "idle" },
      relays: [{ name: "relay-a", version: "0.17.0" }],
      old: false,
      asking: false,
    },
  );
  assert.deepEqual(m.told.at(-1), m.model.get());
});

test("a bot listed before its profile arrived is marked unread: not served for want of a profile, not of a panel", (t) => {
  const r = exchangeRig(t);
  const model = createUpdates({
    exchange: r.exchange,
    // No profile is read: the rig's own reading holds one for its bot.
    reading: {
      subscribe: () => () => {},
      snapshot: () => ({ reading: { profiles: new Map() } }),
    } as never,
    link: {
      get: () => ({
        light: "connected",
        devices: { rows: [{ kind: "bot", active: true, id: BOT }] } as never,
      }),
      subscribe: () => () => {},
    },
    publish: () => {},
  });
  t.after(() => model.stop());
  const [bot] = model.get().bots;
  assert.deepEqual({ served: bot?.served, unread: bot?.unread }, { served: false, unread: true });
  assert.equal(r.sent.length, 0);
});

test("a bot whose profile does not name `updates` is never asked: its version is its profile's, or none", async (t) => {
  const m = rig(t);
  m.profile(["files"], "0.16.0");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 0);
  assert.equal(m.bot().unread, undefined, "its profile was read");
  assert.deepEqual(
    { served: m.bot().served, version: m.bot().version },
    { served: false, version: "0.16.0" },
  );
  m.profile(["files"]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.bot().version, undefined);
  assert.equal(m.r.sent.length, 0);
});

test("a bot that is offline is not asked until it turns online, and again each time it does", async (t) => {
  const m = rig(t, { online: false });
  m.profile(SERVED, "0.17.0");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 0);
  m.setPresent([BOT]);
  await m.r.requests(1);
  await m.answer(0, state());
  await until(() => m.bot().newer === "0.18.0", "read");
  // Offline: what was read stays, marked old.
  m.setPresent([]);
  await until(() => m.bot().old, "marked old");
  assert.equal(m.bot().newer, "0.18.0");
  m.setPresent([BOT]);
  await m.r.requests(2);
  assert.equal(m.bot().old, false);
});

test("a link that is not connected says nothing of a bot: what was read is old, and nothing is asked", async (t) => {
  const m = rig(t);
  m.profile(SERVED, "0.17.0");
  await m.r.requests(1);
  await m.answer(0, state());
  await until(() => m.bot().newer === "0.18.0", "read");
  m.setLight("reconnecting");
  await until(() => m.bot().old, "marked old");
  assert.equal(m.r.sent.length, 1);
});

test("a profile that comes with another version asks again", async (t) => {
  const m = rig(t);
  m.profile(SERVED, "0.17.0");
  await m.r.requests(1);
  m.profile(SERVED, "0.17.0");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 1, "the same version asks nothing");
  m.profile(SERVED, "0.18.0");
  await m.r.requests(2);
});

test("an answer that does not read is not a state: the bot shows what its profile says", async (t) => {
  const m = rig(t);
  m.profile(SERVED, "0.17.0");
  await m.r.requests(1);
  await m.answer(0, "not json");
  await until(() => m.r.calls("deleteMessages").length > 0, "the request is read and deleted");
  assert.deepEqual(
    { version: m.bot().version, newer: m.bot().newer, old: m.bot().old },
    { version: "0.17.0", newer: undefined, old: false },
  );
});

test("an ask that came to nothing because the channels were not read is made again when the reading changes", async (t) => {
  const m = rig(t);
  m.r.arrangement(null, false);
  m.profile(SERVED, "0.17.0");
  await until(() => m.r.sent.length === 0 && m.model.get().bots.length === 1, "the bot is listed");
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(m.r.sent.length, 0, "nothing could be sent");
  m.r.arrangement(PANELS);
  await m.r.requests(1);
  assert.equal(m.r.sent[0]?.panel, "updates");
});

test("a bot's own refusal of `updates`, or an answer that does not read, is not asked again at each change of the reading", async (t) => {
  const refused = rig(t);
  refused.profile(SERVED, "0.17.0");
  await refused.r.requests(1);
  await refused.r.echo(0);
  refused.r.reply(0, { content: { markdown: "The bot did not run this prompt.", session: false } });
  await until(() => refused.r.calls("deleteMessages").length > 0, "the refusal is read");
  const unreadable = rig(t);
  unreadable.profile(SERVED, "0.17.0");
  await unreadable.r.requests(1);
  await unreadable.answer(0, "not json");
  await until(() => unreadable.r.calls("deleteMessages").length > 0, "the answer is read");
  for (const m of [refused, unreadable]) {
    // The reading changes (a message of another place) and the link too: nothing was lost, so nothing is asked.
    m.r.deliver(
      m.r.view("aa".repeat(32), "bb".repeat(16), "text", "cc".repeat(32), '{"markdown":""}'),
    );
    m.setLight("connected");
    m.setPresent([BOT]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(m.r.sent.length, 1, "asked once, whatever the reading does");
    assert.equal(m.timers(), 0);
  }
});

test("a request the relay refuses after queueing it is not asked again until the bot turns online again", async (t) => {
  const m = rig(t);
  m.profile(SERVED, "0.17.0");
  await m.r.requests(1);
  const names: string[] = [];
  for (let n = 0; n < 6; n += 1) {
    if (m.r.sent.length <= n) break;
    names.push(m.r.ref(n).name);
    // The relay refuses what it queued: that is a link event, with no timer, light or profile change beside it.
    m.r.undelivered(PANELS, ...names);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(m.r.sent.length, 1, `asked ${m.r.sent.length} times by the relay's own refusals`);
  assert.equal(m.timers(), 0, "no follow runs");
  // The next ask is the turn of the light's.
  m.setPresent([]);
  m.setPresent([BOT]);
  await m.r.requests(2);
  assert.equal(m.r.sent[1]?.panel, "updates");
});

test("the app's version is told with the bots", async (t) => {
  const m = rig(t);
  m.model.setApp("0.9.0");
  assert.equal(m.model.get().app, "0.9.0");
  assert.equal(m.told.at(-1)?.app, "0.9.0");
});

test("a development app's commit is told with its version, and a release has none", async (t) => {
  const m = rig(t);
  m.model.setApp("0.9.0", "abcdef1");
  assert.equal(m.model.get().appBuild, "abcdef1");
  assert.equal(m.told.at(-1)?.appBuild, "abcdef1");
  m.model.setApp("0.9.0");
  assert.equal("appBuild" in m.model.get(), false);
});

/** A bot that was read and has a newer version, ready to be told to update. */
async function readied(t: TestContext, more: Record<string, unknown> = {}) {
  const m = rig(t);
  m.profile(SERVED, "0.17.0");
  await m.r.requests(1);
  const before = m.told.length;
  await m.answer(0, state(more));
  await until(() => m.told.length > before, "read");
  return m;
}

/** The owner presses Update and the read made for it answers with `more`: request `at` is that read, the next the `update`. */
async function press(m: ReturnType<typeof rig>, at: number, more: Record<string, unknown> = {}) {
  m.model.update(BOT);
  await m.r.requests(at + 1);
  assert.equal(m.r.sent[at]?.panel, "updates");
  await m.answer(at, state(more));
  await m.r.requests(at + 2);
}

/** An answer of a bot that has just started: its first check of npm has not ended. */
const UNCHECKED = { newer: null, checkedAt: null };

/** The bot goes and comes back, as a restart does: request `at` is the ask it then gets, answered with `more`. */
async function restarted(
  m: ReturnType<typeof rig>,
  at: number,
  more: Record<string, unknown> = {},
) {
  m.setPresent([]);
  m.setPresent([BOT]);
  await m.r.requests(at + 1);
  // The relay's version marks the answer as taken: nothing else of it may change.
  const mark = `0.17.${at}`;
  await m.answer(at, state({ ...more, relays: [{ name: "relay-a", version: mark }] }));
  await until(() => m.bot().relays[0]?.version === mark, "the answer is read");
}

test("a bot that has not checked yet keeps the newer version known for the same installed version (#708)", async (t) => {
  const m = await readied(t, needs({ bot: { app: "0.18.0" } }));
  m.model.setApp("0.17.0");
  const { compat } = m.bot();
  assert.equal(compat?.kind, "too-old");
  for (const at of [1, 2]) {
    await restarted(m, at, UNCHECKED);
    assert.equal(m.bot().newer, "0.18.0");
    assert.deepEqual(m.bot().compat, compat, "with what that version declares");
  }
  await restarted(m, 3, { newer: null });
  assert.equal(m.bot().newer, undefined, "a check that ended is believed");
});

test("a bot that has not checked yet and runs another version has no newer one kept (#708)", async (t) => {
  const m = await readied(t);
  await restarted(m, 1, { ...UNCHECKED, installed: "0.18.0" });
  assert.equal(m.bot().newer, undefined);
});

test("a bot that has not checked yet keeps the block of a copy that updates outside the chat (#708)", async (t) => {
  const blocked = { kind: "outside", text: "This copy updates outside the chat." };
  const m = await readied(t, { blocked });
  await restarted(m, 1, UNCHECKED);
  assert.deepEqual(
    { newer: m.bot().newer, kind: m.bot().blockedKind, text: m.bot().blocked },
    { newer: "0.18.0", kind: "outside", text: blocked.text },
  );
});

test("a press whose read finds the bot not checked yet asks about its work for the version shown (#708)", async (t) => {
  const m = await readied(t);
  m.model.update(BOT);
  await m.r.requests(2);
  await m.answer(1, state({ ...UNCHECKED, work: WORK }));
  await until(() => m.bot().question !== undefined, "the question");
  assert.equal(m.r.sent.length, 2, "no `update` yet");
});

test("Update reads again, then sends `update` with the newer version it showed, and a started install is followed", async (t) => {
  const m = await readied(t);
  m.model.update(BOT);
  assert.equal(m.bot().asking, true, "on its way from the press on");
  await m.r.requests(2);
  assert.equal(m.r.sent[1]?.panel, "updates", "what runs now is read first (#632)");
  // A bot older than the field: its answer carries no `work`, and nothing is asked of the owner.
  await m.answer(1, state());
  await m.r.requests(3);
  assert.equal(m.r.sent[2]?.panel, "update");
  assert.equal(m.r.sent[2]?.expect, "0.18.0");
  assert.equal("restart" in (m.r.sent[2] as object), false);
  assert.equal("about" in (m.r.sent[2] as object), false);
  assert.equal(m.bot().asking, true);
  assert.equal(m.bot().question, undefined);
  await m.answer(
    2,
    state({ phase: { kind: "installing", version: "0.18.0" }, outcome: { kind: "started" } }),
    "update.json",
  );
  await until(() => m.bot().phase.kind === "installing", "the phase is shown");
  assert.equal(m.bot().asking, false);
  assert.equal(m.timers(), 1, "the follow-up is on its timer");
});

test("a follow asks about every 60 seconds and stops when the new version runs", async (t) => {
  const m = await readied(t);
  await press(m, 1);
  await m.answer(
    2,
    state({ phase: { kind: "installing", version: "0.18.0" }, outcome: { kind: "started" } }),
    "update.json",
  );
  await until(() => m.bot().phase.kind === "installing", "following");
  m.advance(FOLLOW_EVERY_MS);
  await m.r.requests(4);
  await m.answer(3, state({ phase: { kind: "restarting", version: "0.18.0", note: null } }));
  await until(() => m.bot().phase.kind === "restarting", "restarting");
  assert.equal(m.timers(), 1);
  m.advance(FOLLOW_EVERY_MS);
  await m.r.requests(5);
  await m.answer(4, state({ installed: "0.18.0", newer: null }));
  await until(() => m.bot().version === "0.18.0", "the new version runs");
  assert.equal(m.timers(), 0, "idle on the version asked for ends the follow");
});

test("a follow stops at `failed`, and after about 35 minutes", async (t) => {
  const failed = await readied(t);
  await press(failed, 1);
  await failed.answer(
    2,
    state({ phase: { kind: "installing", version: "0.18.0" }, outcome: { kind: "started" } }),
    "update.json",
  );
  await until(() => failed.bot().phase.kind === "installing", "following");
  failed.advance(FOLLOW_EVERY_MS);
  await failed.r.requests(4);
  await failed.answer(
    3,
    state({ phase: { kind: "failed", version: "0.18.0", text: "npm failed" } }),
  );
  await until(() => failed.bot().phase.kind === "failed", "failed");
  assert.equal(failed.timers(), 0);
});

test("a follow that gets no news ends at its limit", async (t) => {
  const m = await readied(t);
  await press(m, 1);
  await m.answer(
    2,
    state({ phase: { kind: "installing", version: "0.18.0" }, outcome: { kind: "started" } }),
    "update.json",
  );
  await until(() => m.bot().phase.kind === "installing", "following");
  // The bot never answers again: each minute asks, and the limit ends it.
  let asks = 3;
  for (let spent = 0; spent + FOLLOW_EVERY_MS <= FOLLOW_MS; spent += FOLLOW_EVERY_MS) {
    m.advance(FOLLOW_EVERY_MS);
    asks += 1;
    await m.r.requests(asks);
  }
  m.advance(FOLLOW_EVERY_MS);
  assert.equal(m.timers(), 0);
  assert.ok(asks >= 30 && asks <= 40, `about 30 asks, not ${asks}`);
});

test("an update another app or a terminal started is followed as well", async (t) => {
  const m = rig(t);
  m.profile(SERVED, "0.17.0");
  await m.r.requests(1);
  await m.answer(0, state({ phase: { kind: "restarting", version: "0.18.0", note: null } }));
  await until(() => m.bot().phase.kind === "restarting", "restarting");
  assert.equal(m.timers(), 1);
});

test("a bot that is no longer there after an update comes back: its light turns green and it is asked at once", async (t) => {
  const m = await readied(t);
  await press(m, 1);
  await m.answer(
    2,
    state({ phase: { kind: "installing", version: "0.18.0" }, outcome: { kind: "started" } }),
    "update.json",
  );
  await until(() => m.bot().phase.kind === "installing", "following");
  m.setPresent([]);
  m.setPresent([BOT]);
  await m.r.requests(4);
});

test("an update that is stale or refused says why, and starts no follow", async (t) => {
  const stale = await readied(t);
  await press(stale, 1);
  await stale.answer(2, state({ newer: "0.19.0", outcome: { kind: "stale" } }), "update.json");
  await until(() => stale.bot().refusal !== undefined, "the sentence");
  assert.equal(stale.bot().refusal, STALE_SENTENCE);
  assert.equal(stale.bot().newer, "0.19.0");
  assert.equal(stale.timers(), 0);
});

test("a refusal of the bot is its own sentence", async (t) => {
  const m = await readied(t);
  await press(m, 1);
  await m.answer(
    2,
    state({ outcome: { kind: "refused", text: "An update is under way." } }),
    "update.json",
  );
  await until(() => m.bot().refusal !== undefined, "the sentence");
  assert.equal(m.bot().refusal, "An update is under way.");
  assert.equal(m.timers(), 0);
  // Asked again, the sentence goes.
  m.model.update(BOT);
  assert.equal(m.bot().refusal, undefined);
});

test("the bot's own refusal of `update` (it did not run the prompt) reaches the owner, cut to the contract's limit", async (t) => {
  const m = await readied(t);
  await press(m, 1);
  await m.r.echo(2);
  m.r.reply(2, { content: { markdown: "The bot did not run this prompt.", session: false } });
  await until(() => m.bot().refusal !== undefined, "the sentence");
  assert.equal(m.bot().refusal, "The bot did not run this prompt.");
  assert.equal(m.bot().asking, false);
  const long = await readied(t);
  await press(long, 1);
  await long.r.echo(2);
  long.r.reply(2, { content: { markdown: "x".repeat(5000), session: false } });
  await until(() => long.bot().refusal !== undefined, "the long sentence");
  assert.equal(long.bot().refusal?.length, 2000);
});

test("a failure sentence is taken once: the state of an update that runs, read later, does not bring it back", async (t) => {
  const m = await readied(t);
  await press(m, 1);
  await m.answer(2, "not json", "update.json");
  await until(() => m.bot().refusal !== undefined, "the sentence");
  // A terminal starts an update: the next read shows it, which clears the sentence of the press that failed.
  m.profile(SERVED, "0.17.1");
  await m.r.requests(4);
  await m.answer(3, state({ phase: { kind: "installing", version: "0.18.0" } }));
  await until(() => m.bot().phase.kind === "installing", "installing");
  assert.equal(m.bot().refusal, undefined);
  // And the follow's next read, with the failed press still the act panel's last word, does not set it again.
  m.advance(FOLLOW_EVERY_MS);
  await m.r.requests(5);
  await m.answer(4, state({ phase: { kind: "installing", version: "0.18.0" } }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.bot().refusal, undefined);
});

test("Update asks nothing when there is no newer version, the copy cannot be updated from the chat, or an update is under way", async (t) => {
  const none = await readied(t, { newer: null });
  none.model.update(BOT);
  const blocked = await readied(t, {
    blocked: { kind: "outside", text: "This copy updates outside the chat." },
  });
  blocked.model.update(BOT);
  const going = await readied(t, { phase: { kind: "installing", version: "0.18.0" } });
  going.model.update(BOT);
  // A dev pack is updated by hand: the button is not drawn for it, and a press that reached the model asks nothing.
  const dev = await readied(t, { build: "abc1234" });
  dev.model.update(BOT);
  await new Promise((resolve) => setImmediate(resolve));
  for (const m of [none, blocked, going, dev]) assert.equal(m.r.sent.length, 1);
  assert.equal(blocked.bot().blocked, "This copy updates outside the chat.");
  assert.equal(blocked.bot().blockedKind, "outside");
  assert.equal(none.bot().blockedKind, undefined);
});

test("a bot whose copy runs a relay is told with its own sentence and asks nothing when Update is pressed", async (t) => {
  const text =
    "This copy also runs a relay, and a relay is updated by hand. Run `pardner update` on this machine.";
  for (const kind of ["by-hand", "by-hand-unlisted"]) {
    const m = await readied(t, { blocked: { kind, text } });
    assert.equal(m.bot().blocked, text, kind);
    assert.equal(m.bot().blockedKind, kind);
    m.model.update(BOT);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(m.r.sent.length, 1, "nothing but the read");
    assert.equal(m.bot().asking, false);
  }
});

test("a second press while the first is on its way sends nothing more", async (t) => {
  const m = await readied(t);
  m.model.update(BOT);
  m.model.update(BOT);
  await m.r.requests(2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 2, "one read");
  await m.answer(1, state());
  await m.r.requests(3);
  m.model.update(BOT);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 3, "and one update");
});

test("a bot that is not listed, or has no answer yet, is not updated", async (t) => {
  const m = rig(t);
  m.profile(SERVED, "0.17.0");
  await m.r.requests(1);
  m.model.update(BOT);
  m.model.update("ff".repeat(32));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 1);
});

test("a stopped model asks nothing and tells nothing more", async (t) => {
  const m = rig(t);
  m.profile(SERVED, "0.17.0");
  await m.r.requests(1);
  m.model.stop();
  const told = m.told.length;
  m.setPresent([]);
  m.setPresent([BOT]);
  m.model.setApp("1.0.0");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 1);
  assert.equal(m.told.length, told);
});

// ---- the check of an update against what the app knows of the other parts

const needs = (requires: object, more: Record<string, unknown> = {}) => ({
  declaration: { version: "0.18.0", kind: "declared", requires },
  ...more,
});

test("an update that needs a newer app is blocked with the sentence that says so, and a press asks nothing", async (t) => {
  const m = await readied(t, needs({ bot: { app: "0.17.0" } }));
  m.model.setApp("0.16.0");
  assert.deepEqual(m.bot().compat, {
    kind: "too-old",
    text: "Version 0.18.0 of the bot needs the app at 0.17.0 or later, and the app is 0.16.0. Update the app first.",
  });
  m.model.update(BOT);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 1, "nothing but the read");
  assert.equal(m.bot().asking, false);
  // The app updated: the same answer is no longer in the way, and the press is sent.
  m.model.setApp("0.17.0");
  assert.equal(m.bot().compat, undefined);
  await press(m, 1, needs({ bot: { app: "0.17.0" } }));
  assert.equal(m.r.sent[2]?.panel, "update");
});

test("the app's version read after the answer decides, and an app whose version is not known is a warning", async (t) => {
  const m = await readied(t, needs({ bot: { app: "0.17.0" } }));
  assert.equal(m.bot().compat?.kind, "unknown", "no app version yet");
  assert.match(
    m.bot().compat?.text ?? "",
    /with the app: its version is not known here\. The update is not blocked\./,
  );
  await press(m, 1, needs({ bot: { app: "0.17.0" } }));
  assert.equal(m.r.sent[2]?.panel, "update", "a warning keeps the button");
});

test("a relay is not known yet: a minimum for it is a warning that keeps the button, and none is nothing", async (t) => {
  const m = await readied(t, needs({ bot: { app: "0.17.0", relay: "0.17.0" } }));
  m.model.setApp("0.17.0");
  assert.deepEqual(m.bot().compat, {
    kind: "unknown",
    text: "Pardner cannot check that version 0.18.0 of the bot works with the relay: its version is not known here. The update is not blocked.",
  });
  const free = await readied(t, needs({ bot: { app: "0.17.0" } }));
  free.model.setApp("0.17.0");
  assert.equal(free.bot().compat, undefined);
});

test("a relay at a version below the minimum blocks the button with the sentence that says so, and a press asks nothing", async (t) => {
  const m = await readied(t, needs({ bot: { app: "0.17.0", relay: "0.18.0" } }));
  m.model.setApp("0.17.0");
  m.setRelay({ version: "0.17.0" });
  assert.deepEqual(m.bot().compat, {
    kind: "too-old",
    text: "Version 0.18.0 of the bot needs the relay at 0.18.0 or later, and the relay is 0.17.0. Update the relay first, by whoever runs it, by hand: `pardner update` on its machine.",
  });
  m.model.update(BOT);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 1, "nothing but the read");
  // The relay was updated by hand: it reports the new version at its next connection, and the press goes.
  m.setRelay({ version: "0.18.0" });
  assert.equal(m.bot().compat, undefined);
  await press(m, 1, needs({ bot: { app: "0.17.0", relay: "0.18.0" } }));
  assert.equal(m.r.sent[2]?.panel, "update");
});

test("a relay that reports no version, or has not yet, is a warning that keeps the button", async (t) => {
  const m = await readied(t, needs({ bot: { app: "0.17.0", relay: "0.18.0" } }));
  m.model.setApp("0.17.0");
  for (const relay of [undefined, { silent: true as const }, {}]) {
    m.setRelay(relay);
    assert.equal(m.bot().compat?.kind, "unknown", JSON.stringify(relay));
    assert.match(m.bot().compat?.text ?? "", /with the relay: its version is not known here/);
  }
  await press(m, 1, needs({ bot: { app: "0.17.0", relay: "0.18.0" } }));
  assert.equal(m.r.sent[2]?.panel, "update", "a warning keeps the button");
});

test("a relay at or above the minimum passes, and one that reports no version needs no check when nothing asks of it", async (t) => {
  const m = await readied(t, needs({ bot: { app: "0.17.0", relay: "0.17.0" } }));
  m.model.setApp("0.17.0");
  m.setRelay({ version: "0.17.0" });
  assert.equal(m.bot().compat, undefined, "equal passes");
  m.setRelay({ version: "0.19.0" });
  assert.equal(m.bot().compat, undefined, "above passes");
  const free = await readied(t, needs({ bot: { app: "0.17.0" } }));
  free.model.setApp("0.17.0");
  free.setRelay({ silent: true });
  assert.equal(free.bot().compat, undefined);
});

test("nothing is said of a release that declares nothing, of a bot that predates the field, or of no newer version", async (t) => {
  for (const more of [
    { declaration: { version: "0.18.0", kind: "none" } },
    {},
    needs({ bot: { app: "9.0.0" } }, { newer: null }),
  ]) {
    const m = await readied(t, more);
    m.model.setApp("0.1.0");
    assert.equal(m.bot().compat, undefined, JSON.stringify(more));
  }
});

test("a declaration that was not read, or that does not read, or that is for another version, is a warning", async (t) => {
  for (const declaration of [
    { version: "0.18.0", kind: "unknown" },
    { version: "0.18.0", kind: "declared", requires: { bot: { app: "^0.17.0" } } },
    { version: "0.18.0", kind: "declared" },
    { version: "0.17.5", kind: "declared", requires: { bot: { app: "9.0.0" } } },
  ]) {
    const m = await readied(t, { declaration });
    m.model.setApp("0.17.0");
    assert.equal(m.bot().compat?.kind, "unknown", JSON.stringify(declaration));
    assert.match(
      m.bot().compat?.text ?? "",
      /could not read what version 0\.18\.0 of the bot needs/,
    );
  }
});

test("an app version that is no version is a warning, never a pass", async (t) => {
  const m = await readied(t, needs({ bot: { app: "0.17.0" } }));
  m.model.setApp("dev");
  assert.equal(m.bot().compat?.kind, "unknown");
});

// ---- the question before an update restarts a bot at work (#632)

const WORK = {
  rows: [
    {
      channel: "a1".repeat(32),
      thread: "t-1",
      title: "Fix the login",
      hold: "a turn is running",
      call: "Bash: npm test",
    },
    { channel: "b2".repeat(32), thread: "t-2", title: "", hold: "2 shells running" },
  ],
  unsent: 2,
};

/** A bot whose Update found work running: the question is up, and nothing was asked to install. */
async function questioned(t: TestContext) {
  const m = await readied(t);
  m.model.update(BOT);
  await m.r.requests(2);
  await m.answer(1, state({ work: WORK }));
  await until(() => m.bot().question !== undefined, "the question");
  return m;
}

test("with work running Update asks the owner: the rows and what is queued, and no `update` yet", async (t) => {
  const m = await questioned(t);
  assert.deepEqual(m.bot().question, WORK);
  assert.equal(m.bot().asking, false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 2, "nothing but the two reads");
});

for (const restart of ["now", "wait"] as const) {
  test(`the answer \`${restart}\` sends \`update\` with it beside \`expect\``, async (t) => {
    const m = await questioned(t);
    m.model.update(BOT, restart);
    assert.equal(m.bot().question, undefined);
    assert.equal(m.bot().asking, true);
    await m.r.requests(3);
    assert.equal(m.r.sent[2]?.panel, "update");
    assert.equal(m.r.sent[2]?.expect, "0.18.0");
    assert.equal(m.r.sent[2]?.restart, restart);
  });
}

test("`cancel` takes the question away and sends nothing; Update asks again", async (t) => {
  const m = await questioned(t);
  m.model.update(BOT, "cancel");
  assert.equal(m.bot().question, undefined);
  assert.equal(m.bot().asking, false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 2);
  m.model.update(BOT);
  await m.r.requests(3);
  assert.equal(m.r.sent[2]?.panel, "updates");
});

test("an answer with no question up sends nothing", async (t) => {
  const m = await readied(t);
  m.model.update(BOT, "now");
  m.model.update(BOT, "wait");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 1);
});

test("a press while the question is up asks nothing more", async (t) => {
  const m = await questioned(t);
  m.model.update(BOT);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 2);
});

for (const [what, more] of [
  ["a newer version than the one asked about", { newer: "0.19.0" }],
  ["an update under way", { phase: { kind: "installing", version: "0.18.0" } }],
  ["a block", { blocked: { kind: "outside", text: "This copy updates outside the chat." } }],
] as const) {
  test(`${what} takes the question away`, async (t) => {
    const m = await questioned(t);
    m.profile(SERVED, "0.17.1");
    await m.r.requests(3);
    await m.answer(2, state(more));
    await until(() => m.bot().question === undefined, "the question goes");
  });
}

test("a read for the press that fails says why, and no `update` goes", async (t) => {
  const m = await readied(t);
  m.model.update(BOT);
  await m.r.requests(2);
  await m.r.echo(1);
  m.r.reply(1, { content: { markdown: "The bot did not run this prompt.", session: false } });
  await until(() => m.bot().refusal !== undefined, "the sentence");
  assert.equal(m.bot().refusal, "The bot did not run this prompt.");
  assert.equal(m.bot().asking, false);
  assert.equal(m.r.sent.length, 2);
});

test("a newer version that came between the display and the press asks about nothing: the bot says it is stale", async (t) => {
  const m = await readied(t);
  await press(m, 1, { newer: "0.19.0", work: WORK });
  assert.equal(m.r.sent[2]?.panel, "update");
  assert.equal(m.r.sent[2]?.expect, "0.18.0");
  assert.equal(m.bot().question, undefined);
});

test("a press for a bot whose profile no longer lists `updates` asks nothing, and the button does not stay off", async (t) => {
  const m = await readied(t);
  m.profile(["files"], "0.17.0");
  m.model.update(BOT);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 1, "nothing but the read");
  assert.equal(m.bot().asking, false);
});

test("the read for the press that finds a part to update first sends no `update`, as a press on an off button", async (t) => {
  const m = await readied(t);
  m.model.setApp("0.17.0");
  m.model.update(BOT);
  await m.r.requests(2);
  await m.answer(1, state({ ...needs({ bot: { app: "0.18.0" } }), work: WORK }));
  await until(() => m.bot().compat?.kind === "too-old", "the newer declaration");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 2);
  assert.equal(m.bot().asking, false);
  assert.equal(m.bot().question, undefined);
});

test("an answer given once a part has to be updated first sends nothing", async (t) => {
  const m = await readied(t);
  m.model.setApp("0.17.0");
  m.model.update(BOT);
  await m.r.requests(2);
  await m.answer(1, state({ ...needs({ bot: { relay: "0.18.0" } }), work: WORK }));
  await until(() => m.bot().question !== undefined, "the question");
  m.setRelay({ version: "0.17.0" });
  assert.equal(m.bot().compat?.kind, "too-old");
  m.model.update(BOT, "now");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.r.sent.length, 2);
  assert.equal(m.bot().question, undefined);
});
