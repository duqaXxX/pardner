/**
 * The bot's usage (kind 18, into the person's space) and each bound channel's state (kind 8, into
 * the channel), written beside the profile on its rule (paged-history design 4.8) against a real
 * relay in a child process: when each is written, what it holds, what a restart, a minute, a drop
 * and a refusal change.
 */

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { toHex } from "../../../src/chat/relay/hex.ts";
import { relayChat } from "../../../src/chat/relay/module.ts";
import type {
  BotChannelState,
  BotStateSource,
  BotUsage,
  ChatInbound,
} from "../../../src/chat/seam.ts";
import type { ChatContext } from "../../../src/core/port.ts";
import { decodeEpochEntry } from "../../../src/protocol/epochs.ts";
import { head, rowOf } from "../../../src/protocol/items.ts";
import { decodeMessage, openMessage } from "../../../src/protocol/messages.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { platform } from "../../relay/support.ts";
import { botOn, caughtUp, hex, rig, settled, stepClock } from "./relay-rig.ts";

const INTERVAL = 60_000;
const USAGE: BotUsage = {
  at: 1_700_000_000_000,
  session: { percent: 10, resetsAt: 1_700_000_900_000 },
  week: { percent: 30, resetsAt: null },
};
const ROOT = `${"ab".repeat(32)}${"cd".repeat(16)}`;
const SENDER = "ab".repeat(32);
const NAME = "cd".repeat(16);
const STATE: BotChannelState = {
  folder: "/work/docs",
  unbound: false,
  state: "usable",
  defaults: { model: "default", effort: "default", mode: "normal" },
  working: [],
  steps: [],
  github: false,
  repository: false,
};

/** What the core would give: the usage, and the state of each channel by its hex id; every call of `channel` is kept. */
function fakeSource() {
  const o = {
    usage: null as BotUsage | null,
    channels: new Map<string, BotChannelState>(),
    checks: [] as [string, boolean][],
    /** Holds each `channel` call until released, as a check that awaits does. */
    gate: null as Promise<void> | null,
    /** Called in the same synchronous step as `take`, right after it. */
    after: null as (() => void) | null,
  };
  const source: BotStateSource = {
    usage: () => o.usage,
    channels: () => [...o.channels.keys()],
    folder: (channel) => o.channels.get(channel)?.folder,
    channel: async (channel, check, take) => {
      o.checks.push([channel, check]);
      await o.gate;
      const state = o.channels.get(channel);
      if (state) take(state);
      if (state) o.after?.();
    },
  };
  return { o, source };
}

type Rig = Awaited<ReturnType<typeof rig>>;
const written = async (r: Rig, row: RowName, channel?: Bytes) =>
  (await r.held()).messages
    .filter((m) => rowOf(m) === row && (!channel || hex(m.channel) === hex(channel)))
    .map((m) => ({
      epoch: hex(m.epoch),
      run: m.run,
      to: m.to,
      re: m.re,
      channel: hex(m.channel),
      body: r.body(m) as Record<string, unknown>,
    }));
/** The body of one written item, as the state's shape. */
const stateBody = (item: { body: Record<string, unknown> } | undefined): BotChannelState => {
  assert.ok(item, "an item was written");
  return item.body as unknown as BotChannelState;
};
const usages = (r: Rig) => written(r, "usage");
const states = (r: Rig, channel: Bytes = r.talk.channel) => written(r, "channel", channel);

test(
  "the folder of a channel is the source's, read at once, none without one",
  DARWIN,
  async () => {
    const r = await rig();
    const b = botOn(r, { botState: true });
    const { o, source } = fakeSource();
    try {
      const channel = hex(r.channel);
      assert.equal(b.botState?.folder(channel), undefined, "before the core's source");
      b.botState?.source(source);
      assert.equal(b.botState?.folder(channel), undefined, "a channel bound to none");
      o.channels.set(channel, STATE);
      o.gate = new Promise(() => {}); // a check of the folder that has not answered
      assert.equal(b.botState?.folder(channel), "/work/docs");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "the usage is written into the space at the first rest, once a minute, a held change when the minute ends with what it is then; a change of the date alone, and a restart, write none",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    let b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      o.usage = USAGE;
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await usages(r)).length === 1);
      const [first] = await usages(r);
      assert.deepEqual(first?.body, USAGE, "the bot's usage: at, session, week");
      assert.equal(first?.channel, hex(r.channel), "the person's space");
      assert.equal(first?.to, undefined);
      assert.equal(first?.re, undefined);
      assert.equal((await states(r)).length, 0, "no channel is bound");

      o.usage = { ...USAGE, at: USAGE.at + 1 };
      b.botState?.usageChanged();
      await settled(r, b);
      assert.equal(time.waiting(), 0, "the date alone is no difference: no write is held");
      o.usage = { ...USAGE, session: { percent: 11, resetsAt: USAGE.session?.resetsAt ?? null } };
      b.botState?.usageChanged();
      await settled(r, b);
      assert.equal((await usages(r)).length, 1, "the run wrote one a moment ago: held");
      assert.equal(time.waiting(), 1);
      o.usage = {
        ...USAGE,
        session: { percent: 12, resetsAt: USAGE.session?.resetsAt ?? null },
        at: 5,
      };
      b.botState?.usageChanged();
      assert.equal(time.waiting(), 1, "one wait, however many changes");
      time.advance(INTERVAL - 1);
      await settled(r, b);
      assert.equal((await usages(r)).length, 1, "a millisecond short");
      time.advance(1);
      await b.until(async () => (await usages(r)).length === 2);
      assert.deepEqual((await usages(r))[1]?.body, {
        at: 5,
        session: { percent: 12, resetsAt: USAGE.session?.resetsAt },
        week: USAGE.week,
      });
      o.usage = USAGE; // back to what an earlier item says, but the run's newest is another
      b.botState?.usageChanged();
      time.advance(INTERVAL);
      await b.until(async () => (await usages(r)).length === 3);
      await b.stop();

      b = botOn(r, { botState: true, stateClock: time.clock });
      b.botState?.source(source);
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await usages(r)).length, 3, "the same usage as the newest: nothing to write");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "no usage is written while the core holds none, nor before it gives its source",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const { source } = fakeSource();
    const b = botOn(r, { botState: true });
    try {
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await usages(r)).length, 0, "no source yet");
      b.botState?.source(source);
      await settled(r, b);
      assert.equal((await usages(r)).length, 0, "a source with no usage");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a usage whose date the codec refuses is not written, said once, and the bot goes on",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true });
    try {
      o.usage = { ...USAGE, at: Number.NaN };
      b.botState?.source(source);
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await usages(r)).length, 0);
      b.botState?.usageChanged();
      b.botState?.usageChanged();
      const lines = () => b.lines.filter((l) => l.includes("the bot's usage is not written"));
      assert.equal(lines().length, 1, "one line, however often it is decided");
      o.usage = USAGE;
      b.botState?.usageChanged();
      await b.until(async () => (await usages(r)).length === 1);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a usage is cut to what the codec reads: a limit that does not read is none, a cost that does not is left out, and a cost alone is a usage",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      o.usage = {
        ...USAGE,
        session: { percent: Number.NaN, resetsAt: null },
        week: { percent: 30, resetsAt: -1 },
        cost: 2_000_000_000,
      };
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await usages(r)).length === 1);
      assert.deepEqual((await usages(r))[0]?.body, { at: USAGE.at, session: null, week: null });
      o.usage = { at: 7, session: null, week: null, cost: 3.25 };
      b.botState?.usageChanged();
      time.advance(INTERVAL);
      await b.until(async () => (await usages(r)).length === 2);
      assert.deepEqual((await usages(r))[1]?.body, {
        at: 7,
        session: null,
        week: null,
        cost: 3.25,
      });
      assert.equal(
        b.lines.filter((l) => l.includes("is not written")).length,
        0,
        "nothing refused: every cut item was written",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a channel's state is written into the channel at the first rest with its folder, the bind word, the defaults and the working roots, never into the space",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      const talk = hex(r.talk.channel);
      o.channels.set(talk, STATE);
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await states(r)).length === 1);
      const [first] = await states(r);
      assert.deepEqual(first?.body, {
        folder: "/work/docs",
        state: "usable",
        defaults: { model: "default", effort: "default", mode: "normal" },
        working: [],
      });
      assert.equal(first?.to, undefined);
      assert.equal(first?.re, undefined);
      assert.deepEqual(
        o.checks.filter(([, check]) => check).map(([c]) => c),
        [talk],
        "the first decision of the run checks the folder",
      );
      assert.equal((await states(r, r.channel)).length, 0, "nothing in the space");

      // The clock is never advanced: a change waits for no interval.
      o.channels.set(talk, { ...STATE, working: [ROOT] });
      b.botState?.channelChanged(talk, false);
      await b.until(async () => (await states(r)).length === 2);
      assert.deepEqual((await states(r))[1]?.body, {
        folder: "/work/docs",
        state: "usable",
        defaults: STATE.defaults,
        working: [{ sender: SENDER, name: NAME }],
      });
      o.channels.set(talk, STATE);
      b.botState?.channelChanged(talk, false);
      await b.until(async () => (await states(r)).length === 3);
      assert.deepEqual(stateBody((await states(r))[2]).working, []);
      assert.equal(time.waiting(), 0, "no write was held");
      assert.equal(
        o.checks.filter(([, check]) => check).length,
        1,
        "no later decision asked for a check",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a channel's state carries the steps of its threads, and a step that ends while its item is queued leaves the store too",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    let open: () => void = () => {};
    let gate: Promise<void> | null = null;
    let held = 0;
    const b = botOn(r, {
      botState: true,
      stateClock: time.clock,
      submit: (real) => async (k, s, g) => {
        const d = decodeMessage(s);
        if (gate && d.ok && rowOf(d.value.header) === "channel") {
          held += 1;
          await gate;
        }
        return real(k, s, g);
      },
    });
    try {
      const talk = hex(r.talk.channel);
      o.channels.set(talk, STATE);
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await states(r)).length === 1);
      gate = new Promise<void>((resolve) => {
        open = resolve;
      });
      const at = 1_700_000_000_000;
      o.channels.set(talk, { ...STATE, steps: [{ thread: ROOT, path: "/work/docs/a.txt", at }] });
      b.botState?.channelChanged(talk, false);
      await b.until(() => held > 0);
      o.channels.set(talk, STATE);
      b.botState?.channelChanged(talk, false);
      await caughtUp(r, b);
      gate = null;
      open();
      await b.until(async () => (await states(r)).length === 3);
      assert.deepEqual(
        (await states(r)).map((item) => item.body.steps),
        [undefined, [{ sender: SENDER, name: NAME, path: "/work/docs/a.txt", at }], undefined],
      );
      assert.equal(time.waiting(), 0, "no write was held");
    } finally {
      open();
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "changes of a channel's state that come while its item is in flight give one more write, of the newest",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    let open: () => void = () => {};
    let gate: Promise<void> | null = null;
    let held = 0;
    const b = botOn(r, {
      botState: true,
      stateClock: time.clock,
      submit: (real) => async (k, s, g) => {
        const d = decodeMessage(s);
        if (gate && d.ok && rowOf(d.value.header) === "channel") {
          held += 1;
          await gate;
        }
        return real(k, s, g);
      },
    });
    try {
      const talk = hex(r.talk.channel);
      o.channels.set(talk, STATE);
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await states(r)).length === 1);
      gate = new Promise<void>((resolve) => {
        open = resolve;
      });
      o.channels.set(talk, { ...STATE, working: [ROOT] });
      b.botState?.channelChanged(talk, false);
      await b.until(() => held > 0);
      for (const word of ["missing", "untrusted", "unreadable"] as const) {
        o.channels.set(talk, { ...STATE, working: [ROOT], state: word });
        b.botState?.channelChanged(talk, false);
        await caughtUp(r, b);
      }
      assert.equal(
        (b.store.saved.outboxes.get(talk) ?? []).filter((i) => rowOf(i) === "channel").length,
        1,
        "one item of the channel in the outbox, however many changes",
      );
      gate = null;
      open();
      await b.until(async () => (await states(r)).length === 3);
      await r.send({}, { text: "a push the bot reads to rest" });
      await settled(r, b);
      assert.deepEqual(
        (await states(r)).map((item) => stateBody(item).state),
        ["usable", "usable", "unreadable"],
      );
    } finally {
      open();
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "two copies of one bot with two states of a channel write once each and come to rest, with no interval",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const one = fakeSource();
    const two = fakeSource();
    const talk = hex(r.talk.channel);
    one.o.channels.set(talk, STATE);
    two.o.channels.set(talk, { ...STATE, state: "missing" });
    const a = botOn(r, { botState: true, stateClock: time.clock });
    const b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      a.botState?.source(one.source);
      a.connection.start();
      await a.until(async () => (await states(r)).length === 1);
      b.botState?.source(two.source);
      b.connection.start();
      await b.until(async () => (await states(r)).length === 2);
      for (let i = 0; i < 5; i++) {
        await r.send({}, { text: `a quiet push ${i}` });
        await settled(r, a, b);
      }
      assert.equal((await states(r)).length, 2, "neither answers the other");
      one.o.channels.set(talk, { ...STATE, working: [ROOT] });
      a.botState?.channelChanged(talk, false);
      await a.until(async () => (await states(r)).length === 3);
      for (let i = 0; i < 3; i++) {
        await r.send({}, { text: `another quiet push ${i}` });
        await settled(r, a, b);
      }
      assert.equal((await states(r)).length, 3, "one write for the one change");
    } finally {
      await a.stop();
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a channel whose folder was removed is written again, with the last folder and unbound true, and a bind writes it without the flag",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      const talk = hex(r.talk.channel);
      o.channels.set(talk, STATE);
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await states(r)).length === 1);
      assert.equal("unbound" in (stateBody((await states(r))[0]) as object), false);

      o.channels.set(talk, { ...STATE, unbound: true });
      b.botState?.channelChanged(talk, false);
      time.advance(INTERVAL);
      await b.until(async () => (await states(r)).length === 2);
      assert.deepEqual((await states(r))[1]?.body, {
        folder: "/work/docs",
        state: "usable",
        defaults: STATE.defaults,
        working: [],
        unbound: true,
      });

      o.channels.set(talk, STATE);
      b.botState?.channelChanged(talk, true);
      time.advance(INTERVAL);
      await b.until(async () => (await states(r)).length === 3);
      assert.equal("unbound" in (stateBody((await states(r))[2]) as object), false);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a change of github alone is written again, as the flag when true and without it when false",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      const talk = hex(r.talk.channel);
      o.channels.set(talk, STATE);
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await states(r)).length === 1);
      assert.equal("github" in (stateBody((await states(r))[0]) as object), false);

      o.channels.set(talk, { ...STATE, github: true });
      b.botState?.channelChanged(talk, false);
      time.advance(INTERVAL);
      await b.until(async () => (await states(r)).length === 2);
      assert.deepEqual((await states(r))[1]?.body, {
        folder: "/work/docs",
        state: "usable",
        defaults: STATE.defaults,
        working: [],
        github: true,
      });

      o.channels.set(talk, STATE);
      b.botState?.channelChanged(talk, false);
      time.advance(INTERVAL);
      await b.until(async () => (await states(r)).length === 3);
      assert.equal("github" in (stateBody((await states(r))[2]) as object), false);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a change of repository alone is written again, as the flag when true and without it when false",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      const talk = hex(r.talk.channel);
      o.channels.set(talk, STATE);
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await states(r)).length === 1);
      assert.equal("repository" in (stateBody((await states(r))[0]) as object), false);

      o.channels.set(talk, { ...STATE, repository: true });
      b.botState?.channelChanged(talk, false);
      time.advance(INTERVAL);
      await b.until(async () => (await states(r)).length === 2);
      assert.deepEqual((await states(r))[1]?.body, {
        folder: "/work/docs",
        state: "usable",
        defaults: STATE.defaults,
        working: [],
        repository: true,
      });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "the own items read back are not all kept: many writes of one run leave one item in memory, and the decisions are the same",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      o.usage = USAGE;
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await usages(r)).length === 1);
      for (let n = 2; n <= 6; n++) {
        o.usage = { ...USAGE, session: { percent: n, resetsAt: USAGE.session?.resetsAt ?? null } };
        b.botState?.usageChanged();
        time.advance(INTERVAL);
        await b.until(async () => (await usages(r)).length === n);
      }
      await b.until(() => b.botState?.kept() === 1);
      assert.equal(
        b.botState?.kept(),
        1,
        "six items read back, the newest of the run is the one kept",
      );
      b.botState?.usageChanged();
      time.advance(INTERVAL);
      await settled(r, b);
      assert.equal((await usages(r)).length, 6, "what it says is what the newest says: no write");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a state is written for each bound channel, and an unchanged one, a restart that finds the same, and a channel the reading does not know write none",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const other = await r.open(7);
    const { o, source } = fakeSource();
    let b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      const a = hex(r.talk.channel);
      const c = hex(other.channel);
      o.channels.set(a, STATE);
      o.channels.set(c, { ...STATE, folder: "/work/web" });
      o.channels.set("00".repeat(32), STATE); // a channel the relay never told the bot of
      b.botState?.source(source);
      b.connection.start();
      await b.until(
        async () => (await states(r)).length === 1 && (await states(r, other.channel)).length === 1,
      );
      assert.equal(stateBody((await states(r, other.channel))[0]).folder, "/work/web");
      b.botState?.channelChanged(a, false);
      await r.send({}, { text: "a push the bot reads to rest" });
      await settled(r, b);
      assert.equal((await states(r)).length, 1, "what it would write is what it wrote");
      await b.stop();

      b = botOn(r, { botState: true, stateClock: time.clock });
      b.botState?.source(source);
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await states(r)).length, 1, "the newest in the channel says the same");
      assert.equal((await states(r, other.channel)).length, 1);
      assert.ok(
        o.checks.filter(([ch, check]) => ch === a && check).length >= 2,
        "a start checks the folder again",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a state that changed while its check was awaited is written as the source handed it, with no await between the hand-over and the queue",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      const talk = hex(r.talk.channel);
      o.channels.set(talk, STATE);
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await states(r)).length === 1);
      // A write of the channel is in the outbox, not read back, when the next decision is made.
      let release: () => void = () => {};
      o.gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      o.channels.set(talk, { ...STATE, folder: "/work/other" });
      // The bind's check is asked when the bot has processed the change, which the acknowledgement of the first write may precede.
      const asked = o.checks.length;
      b.botState?.channelChanged(talk, true);
      await b
        .until(() => o.checks.slice(asked).some(([channel, check]) => channel === talk && check))
        .catch((error: Error) => {
          throw new Error(
            `a bind asks for the check; the checks since were ${JSON.stringify(o.checks.slice(asked))}: ${error.message}`,
          );
        });
      const inOutbox = () =>
        (b.store.saved.outboxes.get(toHex(r.talk.channel)) ?? []).filter(
          (i) => rowOf(i) === "channel",
        ).length;
      let before = -1;
      let during = -1;
      o.after = () => {
        // The first hand-over that queued: a later one, after the item landed, queues nothing.
        if (before >= 0 && during < 0) during = inOutbox();
      };
      const real = b.outbox.queue.bind(b.outbox);
      b.outbox.queue = (channel, draft, also) => {
        before = inOutbox();
        return real(channel, draft, also);
      };
      release();
      await settled(r, b);
      time.advance(INTERVAL); // the first write was a moment ago: the change is held to the minute's end
      await b.until(async () => (await states(r)).length === 2);
      assert.equal(stateBody((await states(r))[1]).folder, "/work/other");
      assert.equal(before, 0, "queued once the source handed the state over");
      assert.equal(during, 1, "and in the same step: it was in the outbox when `take` returned");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a state the codec refuses is not written, the other channels' are, and a bad root among good ones is cut",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const other = await r.open(8);
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true });
    try {
      const a = hex(r.talk.channel);
      const c = hex(other.channel);
      o.channels.set(a, { ...STATE, folder: "" });
      o.channels.set(c, { ...STATE, working: ["not a thread id", ROOT] });
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await states(r, other.channel)).length === 1);
      assert.deepEqual(stateBody((await states(r, other.channel))[0]).working, [
        { sender: SENDER, name: NAME },
      ]);
      assert.equal((await states(r)).length, 0);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a state is cut to what the codec reads: a model or an effort that does not read is the default word; a folder that does not is no state, said once for the channel",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const other = await r.open(8);
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true });
    try {
      const a = hex(r.talk.channel);
      const c = hex(other.channel);
      o.channels.set(a, {
        ...STATE,
        folder: `/${"x".repeat(1_024)}`,
      });
      o.channels.set(c, {
        ...STATE,
        defaults: { model: "m".repeat(200), effort: "hi\u2028gh", mode: "plan" },
      });
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await states(r, other.channel)).length === 1);
      assert.deepEqual(stateBody((await states(r, other.channel))[0]).defaults, {
        model: "default",
        effort: "default",
        mode: "plan",
      });
      assert.equal((await states(r)).length, 0, "no state for the folder that does not read");
      b.botState?.channelChanged(a, false);
      b.botState?.channelChanged(a, false);
      await settled(r, b);
      const lines = b.lines.filter((l) => l.includes("a channel's state is not written"));
      assert.equal(lines.length, 1, "once for the channel, however often it is decided");
      assert.ok(lines[0]?.includes(a.slice(0, 8)), "naming the channel");
      assert.ok(!lines[0]?.includes("xxxx"), "never the folder");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a state writes defaults that plan with bypass after it as the mode bypass with plan, which an older reader shows as bypass",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const other = await r.open(8);
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true });
    try {
      o.channels.set(hex(r.talk.channel), {
        ...STATE,
        defaults: { ...STATE.defaults, mode: "plan", bypass: true },
      });
      o.channels.set(hex(other.channel), {
        ...STATE,
        defaults: { ...STATE.defaults, mode: "plan" },
      });
      b.botState?.source(source);
      b.connection.start();
      await b.until(
        async () => (await states(r)).length === 1 && (await states(r, other.channel)).length === 1,
      );
      assert.deepEqual(stateBody((await states(r))[0]).defaults, {
        model: "default",
        effort: "default",
        mode: "bypass",
        plan: true,
      });
      assert.deepEqual(stateBody((await states(r, other.channel))[0]).defaults, {
        model: "default",
        effort: "default",
        mode: "plan",
      });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a usage with a cost is written with it, as the turn-end message carries it",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true });
    try {
      o.usage = { ...USAGE, cost: 1.84 };
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await usages(r)).length === 1);
      assert.deepEqual((await usages(r))[0]?.body, { ...USAGE, cost: 1.84 });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

for (const { kind, words, name } of [
  { kind: "usage" as const, words: "the bot's usage", name: "usage" },
  { kind: "channel" as const, words: "a channel's state", name: "state" },
]) {
  test(
    `a store that keeps rejecting the ${name} gets one retry at the next tick, then one attempt and one line a minute`,
    DARWIN,
    async () => {
      const r = await rig({ space: true });
      const time = stepClock();
      const { o, source } = fakeSource();
      const b = botOn(r, { botState: true, stateClock: time.clock });
      let attempts = 0;
      const real = b.outbox.queue.bind(b.outbox);
      // Both kinds are rejected: the other kind written would be read back to a rest of its own, a tick
      // that could bring the retry before the first rejection is counted.
      b.outbox.queue = async (channel, draft, also) => {
        if (rowOf(draft) !== "usage" && rowOf(draft) !== "channel")
          return real(channel, draft, also);
        if (rowOf(draft) === kind) attempts += 1;
        throw new Error("disk full");
      };
      const failures = () =>
        b.lines.filter((l) => l.includes(`the store did not write ${words}`)).length;
      try {
        o.usage = USAGE;
        o.channels.set(hex(r.talk.channel), STATE);
        b.botState?.source(source);
        b.connection.start();
        await b.until(() => failures() === 1);
        assert.equal(attempts, 1);
        await r.send({}, { text: "a push the bot reads to rest" });
        await b.until(() => attempts === 2); // the retry at the next tick, not a minute later
        for (let i = 0; i < 3; i += 1) {
          await r.send({}, { text: "another push" });
          await settled(r, b);
        }
        assert.equal(attempts, 2, "the minute holds every later tick");
        assert.equal(failures(), 1, "the retry's own rejection adds no line");
        time.advance(INTERVAL);
        await b.until(() => attempts === 3);
        assert.equal(failures(), 2, "one line for the attempt of the next minute");
        for (let i = 0; i < 2; i += 1) {
          await r.send({}, { text: "another push" });
          await settled(r, b);
        }
        assert.equal(attempts, 3, "and a new minute begins at that attempt");
      } finally {
        await b.stop();
        await r.stop();
      }
    },
  );
}

test(
  "a store that rejected once and then works writes the state at the next tick, and no minute was counted for the rejection",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    const b = botOn(r, { botState: true, stateClock: time.clock });
    let failed = false;
    const real = b.outbox.queue.bind(b.outbox);
    b.outbox.queue = async (channel, draft, also) => {
      if (rowOf(draft) !== "channel" || failed) return real(channel, draft, also);
      failed = true;
      throw new Error("disk full");
    };
    try {
      o.channels.set(hex(r.talk.channel), STATE);
      b.botState?.source(source);
      b.connection.start();
      await b.until(() => failed);
      await r.send({}, { text: "a push the bot reads to rest" });
      await b.until(async () => (await states(r)).length === 1);
      assert.equal(time.waiting(), 0, "nothing was written before, so no minute is counted");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a bind's request to check again is kept until a decision takes it: one that lands while the reading is not at rest is not lost",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const { o, source } = fakeSource();
    // The word the core would give: the kept one, until the folder is checked again.
    let fresh: BotChannelState["state"] = "untrusted";
    const word = { kept: "untrusted" as BotChannelState["state"] };
    source.channel = async (channel, check, take) => {
      o.checks.push([channel, check]);
      if (check) word.kept = fresh;
      take({ ...STATE, state: word.kept });
    };
    const b = botOn(r, { botState: true, stateClock: time.clock });
    try {
      const talk = hex(r.talk.channel);
      const ws = b.botState;
      assert.ok(ws);
      o.channels.set(talk, STATE);
      ws.source(source);
      b.connection.start();
      await b.until(async () => (await states(r)).length === 1);
      assert.equal(stateBody((await states(r))[0]).state, "untrusted");
      await settled(r, b);
      let told = false;
      let sendable: boolean | undefined;
      const take = ws.take.bind(ws);
      ws.take = (out) => {
        if (!told && out.do === "message" && rowOf(out.message.header) === "text") {
          told = true;
          sendable = b.connection.reading.sendable;
          fresh = "usable"; // the owner trusted the folder, then bound it again
          ws.channelChanged(talk, true);
        }
        take(out);
      };
      await r.send({}, { text: "traffic read while the bind lands" });
      await b.until(() => told);
      assert.equal(sendable, false, "the bind landed between an item and its head");
      time.advance(INTERVAL);
      await b.until(async () => (await states(r)).length === 2);
      assert.equal(stateBody((await states(r))[1]).state, "usable", "the folder was checked again");
      assert.equal(o.checks.filter(([, c]) => c).length, 2, "once at the start, once for the bind");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

for (const where of ["queuing", "in the outbox"] as const) {
  test(
    `a change that arrives while the state's item is ${where} is written once that item lands, with no other event`,
    DARWIN,
    async () => {
      const r = await rig({ space: true });
      const time = stepClock();
      const { o, source } = fakeSource();
      let open: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        open = resolve;
      });
      const b = botOn(r, {
        botState: true,
        stateClock: time.clock,
        submit: (real) => async (k, s, g) => {
          const d = decodeMessage(s);
          if (where === "in the outbox" && d.ok && rowOf(d.value.header) === "channel") await gate;
          return real(k, s, g);
        },
      });
      if (where === "queuing") {
        const real = b.outbox.queue.bind(b.outbox);
        b.outbox.queue = async (channel, draft, also) => {
          if (rowOf(draft) === "channel") await gate;
          return real(channel, draft, also);
        };
      }
      try {
        const talk = hex(r.talk.channel);
        o.channels.set(talk, STATE);
        b.botState?.source(source);
        b.connection.start();
        await b.until(async () => o.checks.length > 0);
        await caughtUp(r, b);
        o.channels.set(talk, { ...STATE, working: [ROOT] });
        b.botState?.channelChanged(talk, false);
        await caughtUp(r, b);
        open();
        // The clock is never advanced: the change is written at the first item's read-back.
        await b.until(async () => (await states(r)).length === 2);
        assert.deepEqual(stateBody((await states(r))[1]).working, [{ sender: SENDER, name: NAME }]);
      } finally {
        open();
        await b.stop();
        await r.stop();
      }
    },
  );
}

test(
  "a relay that refuses the usage is no fault and gets no second in the run; one that refuses a channel's state stops that channel alone",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const other = await r.open(9);
    const refused = { usage: true, state: hex(r.talk.channel) as string | null };
    const b = botOn(r, {
      botState: true,
      stateClock: time.clock,
      submit: (real) => async (k, s, g) => {
        const d = decodeMessage(s);
        if (d.ok && refused.usage && rowOf(d.value.header) === "usage") return 1;
        if (
          d.ok &&
          rowOf(d.value.header) === "channel" &&
          hex(d.value.header.channel) === refused.state
        )
          return 1;
        return real(k, s, g);
      },
    });
    const { o, source } = fakeSource();
    try {
      const a = hex(r.talk.channel);
      const c = hex(other.channel);
      o.usage = USAGE;
      o.channels.set(a, STATE);
      o.channels.set(c, STATE);
      b.botState?.source(source);
      b.connection.start();
      await b.until(() => b.lines.includes("relay: the relay refused the bot's usage"));
      await b.until(() => b.outbox.stateDropped.has(a));
      assert.equal(b.outbox.usageDropped, true);
      assert.equal(b.outbox.stateDropped.has(c), false, "the other channel's state is not dropped");
      await b.until(async () => (await states(r, other.channel)).length === 1);

      refused.usage = false;
      refused.state = null;
      o.usage = { ...USAGE, session: { percent: 50, resetsAt: null } };
      o.channels.set(a, { ...STATE, state: "missing" });
      o.channels.set(c, { ...STATE, state: "missing" });
      b.botState?.usageChanged();
      b.botState?.channelChanged(a, false);
      b.botState?.channelChanged(c, false);
      time.advance(INTERVAL);
      await b.until(async () => (await states(r, other.channel)).length === 2);
      await settled(r, b);
      assert.equal((await usages(r)).length, 0, "no usage after the refusal, whatever changes");
      assert.equal((await states(r)).length, 0, "no state in the channel that was refused");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a usage and a state not built at a restart are dropped: the next run decides again from what it holds",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const hold =
      (real: (k: 2 | 3 | 4 | 6, s: Bytes, g: Bytes) => Promise<number | undefined>) =>
      async (k: 2 | 3 | 4 | 6, s: Bytes, g: Bytes) => {
        const d = decodeMessage(s);
        // A message of kind 1 the relay never answers holds what is queued behind it, not built.
        return d.ok && rowOf(d.value.header) === "text" ? undefined : real(k, s, g);
      };
    let b = botOn(r, { botState: true, submit: hold });
    try {
      const talk = hex(r.talk.channel);
      const { o, source } = fakeSource();
      o.usage = USAGE;
      o.channels.set(talk, STATE);
      await b.outbox.queue(r.talk.channel, { ...head("text"), content: "{}" });
      await b.outbox.queue(r.channel, { ...head("text"), content: "{}" }).catch(() => {});
      b.botState?.source(source);
      b.connection.start();
      await b.until(() =>
        [...b.store.saved.outboxes.values()].some((l) =>
          l.some((i) => (rowOf(i) === "channel" || rowOf(i) === "usage") && !i.built),
        ),
      );
      await b.stop();

      b = botOn(r, { botState: true });
      assert.deepEqual(
        [...b.store.saved.outboxes.values()]
          .flat()
          .filter((i) => rowOf(i) === "channel" || rowOf(i) === "usage"),
        [],
        "dropped when the outbox starts, before anything is built",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("after stop() no wait is held and nothing is written, whatever changes", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  const { o, source } = fakeSource();
  const b = botOn(r, { botState: true, stateClock: time.clock });
  try {
    o.usage = USAGE;
    b.botState?.source(source);
    b.connection.start();
    await b.until(async () => (await usages(r)).length === 1);
    time.advance(INTERVAL);
    b.botState?.stop();
    o.usage = { ...USAGE, session: { percent: 99, resetsAt: null } };
    b.botState?.usageChanged();
    await settled(r, b);
    assert.equal(time.waiting(), 0, "no wait is held after the stop");
    time.advance(INTERVAL);
    await settled(r, b);
    assert.equal((await usages(r)).length, 1);
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "the relay module wires the writers: a provider built from the entry takes the core's source and writes the usage",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const context = {
      variables: {
        RELAY_ADDRESS: `127.0.0.1:${r.port}`,
        PARDNER_BOT_HANDLE: "wired",
      },
      configDir: r.dir,
      scratchDir: join(r.dir, "uploads"),
    } as unknown as ChatContext;
    const provider = await relayChat().build(context);
    try {
      assert.ok(provider.botState, "the relay chat tells its app the bot's state");
      const { o, source } = fakeSource();
      o.usage = USAGE;
      provider.botState.source(source);
      await provider.start({} as ChatInbound);
      for (let end = Date.now() + 20_000; (await usages(r)).length === 0; ) {
        assert.ok(Date.now() < end, "waited for what never came");
        await new Promise((s) => setTimeout(s, 25));
      }
      assert.deepEqual((await usages(r))[0]?.body, USAGE);
    } finally {
      await provider.stop();
      await provider.close();
      await r.stop();
    }
  },
);

test(
  "messages rule 8: a state dropped for a refused channel key is written again once the channel has a key",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const talk = r.talk.channel;
    let refuse = false;
    let asked = 0;
    const b = botOn(r, {
      botState: true,
      submit: (real) => async (k, s, g) => {
        const epoch = k === 3 ? decodeEpochEntry(s) : undefined;
        if (!refuse || !epoch?.ok || hex(epoch.value.channel) !== hex(talk)) return real(k, s, g);
        asked++;
        return 1;
      },
    });
    const { o, source } = fakeSource();
    // The newer epoch is the bot's own, which the rig holds no key of: the bot's reading opens it.
    const sent = async () =>
      (await r.held()).messages.filter(
        (m) => rowOf(m) === "channel" && hex(m.channel) === hex(talk),
      );
    try {
      o.channels.set(hex(talk), STATE);
      b.botState?.source(source);
      b.connection.start();
      await b.until(async () => (await sent()).length === 1);
      refuse = true;
      await r.close(); // a renewed reading key closes the epoch: the channel needs a new one
      await b.until(() => asked === 1);
      o.channels.set(hex(talk), { ...STATE, state: "missing" });
      b.botState?.channelChanged(hex(talk), false);
      await b.until(() => b.lines.some((l) => /refused its channel's new key/.test(l)));
      refuse = false;
      const incarnation = b.store.saved.incarnation as Bytes;
      b.outbox.take({ do: "incarnation", incarnation, first: false, changed: false });
      b.botState?.channelChanged(hex(talk), false);
      await b.until(async () => (await sent()).length === 2);
      const newest = decodeMessage((await sent())[1]?.signed as Bytes);
      assert.ok(newest.ok);
      const key = b.connection.reading.channel(talk)?.key as Bytes;
      const opened = openMessage(platform, key, newest.value);
      assert.ok(opened.ok);
      assert.equal(JSON.parse(opened.value.content).state, "missing");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);
