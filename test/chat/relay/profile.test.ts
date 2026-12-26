/**
 * The bot's profile (bot-profile design 3.2, 4.3) against a real relay in a child process: when the
 * bot writes it, what it holds, what a restart, an account and a new epoch change, and a relay that
 * refuses it.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { relayChat } from "../../../src/chat/relay/module.ts";
import type { ChatInbound, ModelInfo } from "../../../src/chat/seam.ts";
import type { ChatContext } from "../../../src/core/port.ts";
import { KIND_PROFILE } from "../../../src/protocol/kinds.ts";
import { decodeMessage } from "../../../src/protocol/messages.ts";
import { installedVersion } from "../../../src/version.ts";
import { DARWIN } from "../../relay/process-support.ts";
import { botOn, rig, settled, stepClock } from "./relay-rig.ts";

const PANELS = [
  "files",
  "github",
  "issue-templates",
  "commit",
  "github-item",
  "updates",
  "usage",
  "agent",
];
const ACCOUNT = { name: "alice@example.com", plan: "Max" };

/** What a profile's content holds that the tests read beyond its name. */
interface Body {
  name: string;
  panels?: string[];
  start?: boolean;
  models?: { value: string }[];
  folders?: string[];
  version?: string;
  build?: string;
}

/** The profiles the relay holds, in its order, each with its epoch and the content a device opens. */
async function profiles(r: Awaited<ReturnType<typeof rig>>) {
  const held = await r.held();
  return held.messages
    .filter((m) => m.kind === KIND_PROFILE)
    .map((m) => ({
      epoch: Buffer.from(m.epoch).toString("hex"),
      body: r.body(m) as unknown as Body,
      run: m.run,
    }));
}

const BOB = { name: "bob@example.com", plan: null };
const INTERVAL = 60_000;
/** The agent's list as `AgentInfo.models` gives it. */
const model = (value: string, over: Partial<ModelInfo> = {}): ModelInfo => ({
  value,
  isDefault: false,
  resolvedModel: null,
  displayName: value.toUpperCase(),
  supportsEffort: false,
  supportedEffortLevels: [],
  ...over,
});
const LIST = [
  model("default", {
    isDefault: true,
    supportsEffort: true,
    supportedEffortLevels: ["low", "high"],
  }),
  model("haiku"),
];
const WIRE = [
  { value: "default", name: "DEFAULT", effort: ["low", "high"], default: true },
  { value: "haiku", name: "HAIKU" },
];

test(
  "a bot writes its profile at its first rest and its changes within the run, one a minute, a held one when the minute ends; a restart with the same configuration writes none",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
    try {
      b.connection.start();
      await b.rested();
      await b.until(async () => (await profiles(r)).length === 1);
      assert.deepEqual(
        (await profiles(r))[0]?.body,
        { name: "mini", panels: PANELS, start: true, card: true },
        "no account known yet",
      );
      b.profile?.account(ACCOUNT);
      await settled(r, b);
      assert.equal((await profiles(r)).length, 1, "the run wrote one a moment ago: held");
      assert.equal(time.waiting(), 1, "the write waits for the minute's end");
      time.advance(INTERVAL - 1);
      await settled(r, b);
      assert.equal((await profiles(r)).length, 1, "a millisecond short");
      time.advance(1);
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1]?.body, {
        name: "mini",
        panels: PANELS,
        start: true,
        card: true,
        account: ACCOUNT,
      });
      b.profile?.account(BOB); // another login within the run: written, a minute after the last
      b.profile?.account(ACCOUNT); // and back before the minute ends: nothing to write
      time.advance(INTERVAL);
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await settled(r, b);
      assert.equal((await profiles(r)).length, 2, "what it would write is what it wrote");
      await b.stop();

      b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await profiles(r)).length, 2, "the same profile, nothing to write");
      b.profile?.account(ACCOUNT);
      await settled(r, b);
      assert.equal((await profiles(r)).length, 2, "the account it showed before");
      await b.stop();

      b = botOn(r, { profile: { name: "studio" }, profileClock: time.clock }); // a change of configuration takes a restart
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 3);
      assert.deepEqual(
        (await profiles(r))[2]?.body,
        { name: "studio", panels: PANELS, start: true, card: true, account: ACCOUNT },
        "the account of its newest profile, while this run does not know it",
      );
      assert.deepEqual(
        b.lines.filter((l) => /another|refused/.test(l)),
        [],
        "one process, one bot of that name",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "the model list rides the profile: written when the first session connects, kept across a restart, rewritten when it changes, never when it does not",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
    try {
      b.connection.start();
      await b.rested();
      await b.until(async () => (await profiles(r)).length === 1);
      assert.deepEqual(
        (await profiles(r))[0]?.body,
        { name: "mini", panels: PANELS, start: true, card: true },
        "no session connected yet",
      );
      b.profile?.models(LIST);
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1]?.body, {
        name: "mini",
        panels: PANELS,
        start: true,
        card: true,
        models: WIRE,
      });
      b.profile?.models(LIST.map((m) => ({ ...m }))); // another session connecting: the same list
      time.advance(INTERVAL);
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await settled(r, b);
      assert.equal((await profiles(r)).length, 2, "an unchanged list is no write");
      b.profile?.models([...LIST, model("opus", { supportsEffort: true })]); // supports effort, lists no level
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 3);
      assert.deepEqual((await profiles(r))[2]?.body, {
        panels: PANELS,
        start: true,
        card: true,
        name: "mini",
        models: [...WIRE, { value: "opus", name: "OPUS" }],
      });
      await b.stop();

      // A restart before any session connects: the list of the newest profile stays, the same
      // configuration writes nothing, a changed one carries it.
      b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await profiles(r)).length, 3, "no list known yet is no difference");
      await b.stop();
      b = botOn(r, { profile: { name: "studio" }, profileClock: time.clock });
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 4);
      assert.deepEqual((await profiles(r))[3]?.body, {
        panels: PANELS,
        start: true,
        card: true,
        name: "studio",
        models: [...WIRE, { value: "opus", name: "OPUS" }],
      });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a list that changes while a write waits for the minute is written once, with what it is then; a change back writes none",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
    try {
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 1);
      b.profile?.models([model("a")]);
      b.profile?.models([model("a"), model("b")]);
      b.profile?.models([model("a"), model("b"), model("c")]);
      await settled(r, b);
      assert.equal((await profiles(r)).length, 1);
      assert.equal(time.waiting(), 1, "one wait, however many changes");
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual(
        (await profiles(r))[1]?.body.models?.map((m) => m.value),
        ["a", "b", "c"],
      );
      b.profile?.models([model("a")]);
      b.profile?.models([model("a"), model("b"), model("c")]); // back to what is written
      time.advance(INTERVAL);
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await settled(r, b);
      assert.equal((await profiles(r)).length, 2, "what it would write is what the run wrote");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a change made while the last profile is still in the outbox is written once that one lands, a minute after it",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let release: (() => void) | undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const b = botOn(r, {
      profile: { name: "mini" },
      profileClock: time.clock,
      submit: (real) => async (k, s, g) => {
        const d = decodeMessage(s);
        if (d.ok && d.value.header.kind === KIND_PROFILE) await slow;
        return real(k, s, g);
      },
    });
    try {
      b.connection.start();
      await b.until(() => b.queued().some((i) => i.kind === KIND_PROFILE));
      b.profile?.models([model("a")]);
      release?.();
      await b.until(async () => (await profiles(r)).length === 1);
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1]?.body, {
        panels: PANELS,
        start: true,
        card: true,
        name: "mini",
        models: [{ value: "a", name: "A" }],
      });
    } finally {
      release?.();
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a stop drops the wait for the minute's end: nothing is written afterwards",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
    try {
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 1);
      b.profile?.models([model("a")]);
      await settled(r, b); // the decision is made at the end of the tick
      assert.equal(time.waiting(), 1);
      b.profile?.stop();
      assert.equal(time.waiting(), 0);
      time.advance(INTERVAL);
      await settled(r, b);
      assert.equal((await profiles(r)).length, 1);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("a stop in the tick of a change drops the decision that tick would make", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
  try {
    b.connection.start();
    await b.until(async () => (await profiles(r)).length === 1);
    // Past the minute: a decision made after the stop would queue the model list at once.
    time.advance(INTERVAL);
    b.profile?.models([model("a")]);
    b.profile?.stop();
    await settled(r, b);
    assert.equal(time.waiting(), 0, "no wait is held after the stop");
    time.advance(INTERVAL);
    await settled(r, b);
    assert.equal((await profiles(r)).length, 1);
    assert.deepEqual(b.queued(), []);
  } finally {
    await b.stop();
    await r.stop();
  }
});

test(
  "a new epoch gets the bot's profile; a relay that refuses a profile is no fault and gets no second one in the run",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    let refuse = false;
    const b = botOn(r, {
      profile: { name: "mini" },
      submit: (real) => async (k, s, g) => {
        const d = decodeMessage(s);
        return refuse && d.ok && d.value.header.kind === KIND_PROFILE ? 1 : real(k, s, g);
      },
    });
    try {
      b.connection.start();
      b.profile?.account(null);
      await b.until(async () => (await profiles(r)).length === 1);
      await r.epoch();
      await b.until(async () => (await profiles(r)).length === 2);
      const [first, second] = await profiles(r);
      assert.notEqual(first?.epoch, second?.epoch);
      assert.deepEqual(
        second?.body,
        { name: "mini", panels: PANELS, start: true, card: true },
        "an agent that reports no account",
      );

      refuse = true;
      await r.epoch();
      await b.until(() => b.lines.includes("relay: the relay refused the bot's profile"));
      assert.equal(b.outbox.profileDropped, true);
      assert.deepEqual(b.queued(), []);
      assert.equal(b.store.saved.faults.size, 0, "the channel goes on");
      await b.outbox.queue(r.talk.channel, { kind: 8, content: "{}" });
      await b.until(async () => (await r.held()).messages.some((m) => m.kind === 8));
      await settled(r, b);
      assert.equal(
        b.lines.filter((l) => l === "relay: the relay refused the bot's profile").length,
        1,
        "no other profile after the refusal",
      );
      assert.equal((await profiles(r)).length, 2);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a profile still in the outbox at a restart is the one sent: the next run writes no second",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const unanswered = botOn(r, {
      profile: { name: "mini" },
      submit: (real) => async (k, s, g) => {
        const d = decodeMessage(s);
        return d.ok && d.value.header.kind === KIND_PROFILE ? undefined : real(k, s, g);
      },
    });
    let b = unanswered;
    try {
      unanswered.connection.start();
      await unanswered.until(() => unanswered.queued().some((i) => i.kind === KIND_PROFILE));
      await unanswered.stop();
      b = botOn(r, { profile: { name: "mini" } });
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 1);
      await b.until(() => b.queued().length === 0);
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await settled(r, b);
      assert.equal((await profiles(r)).length, 1);
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "two processes with one bot key and two names write one profile each, and one of them says so",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const a = botOn(r, { profile: { name: "mini" } });
    const b = botOn(r, { profile: { name: "mini-copy" } });
    try {
      a.connection.start();
      await a.until(async () => (await profiles(r)).length === 1);
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 2);
      await r.send({ kind: 1 }, { text: "a push both read to rest" });
      await a.until(() => a.lines.includes("relay: another process is writing as this bot"));
      await settled(r, a, b);
      const held = await profiles(r);
      assert.deepEqual(
        held.map((p) => p.body.name),
        ["mini", "mini-copy"],
        "no answer to each other: each compares with its own run's profile (condition 3)",
      );
    } finally {
      await a.stop();
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "two copies of one bot with two configurations and a changing list write one profile for each change and come to rest, whatever the minutes",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const timeA = stepClock();
    const timeB = stepClock();
    const a = botOn(r, { profile: { name: "mini" }, profileClock: timeA.clock });
    const b = botOn(r, { profile: { name: "mini-copy" }, profileClock: timeB.clock });
    try {
      a.connection.start();
      await a.until(async () => (await profiles(r)).length === 1);
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 2);
      for (let i = 1; i <= 3; i++) {
        a.profile?.models([model(`a${i}`)]);
        b.profile?.models([model(`b${i}`)]);
        timeA.advance(INTERVAL);
        timeB.advance(INTERVAL);
        await a.until(async () => (await profiles(r)).length === 2 + 2 * i);
        await r.send({ kind: 1 }, { text: `a push both read to rest ${i}` });
      }
      for (let i = 0; i < 5; i++) {
        timeA.advance(INTERVAL);
        timeB.advance(INTERVAL);
        await r.send({ kind: 1 }, { text: `a quiet push ${i}` });
        await settled(r, a, b);
      }
      const held = await profiles(r);
      assert.equal(held.length, 8, "two at the start, then one for each change of each copy");
      assert.deepEqual(
        held
          .slice(-2)
          .map((p) => `${p.body.name} ${p.body.models?.[0]?.value}`)
          .sort(),
        ["mini a3", "mini-copy b3"],
        "each copy's last profile, in either order",
      );
    } finally {
      await a.stop();
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a bot that reads another bot of its owner's under its own name says so once, and still writes its own",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const second = await r.addBot();
    await r.epoch(); // sealed to both bots
    const other = botOn(r, { dir: second.dir, profile: { name: "mini" } });
    let b = other;
    try {
      other.connection.start();
      await other.until(async () => (await profiles(r)).length === 1);
      await other.stop();
      b = botOn(r, { profile: { name: "mini" } });
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 2); // the line comes at its first rest, before it
      assert.deepEqual(
        b.lines.filter((l) => l.includes("also named")),
        ["relay: another bot of this owner is also named mini"],
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a store whose write fails is logged, never a rejection: the profile it kept in memory lands once",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
    try {
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 1);
      const write = b.store.change.bind(b.store);
      // As the real store fails: the edit applied in memory, then the write rejects.
      b.store.change = (edit) =>
        write(edit).then(() => Promise.reject(new Error("the disk is full")));
      b.profile?.account(ACCOUNT); // the second write of the run, a minute after the first
      time.advance(INTERVAL);
      await b.until(() => b.lines.includes("relay: the store did not write: the disk is full"));
      b.store.change = write;
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await b.until(async () => (await profiles(r)).length === 2);
      await settled(r, b);
      assert.deepEqual(
        (await profiles(r)).map((p) => p.body),
        [
          { name: "mini", panels: PANELS, start: true, card: true },
          { name: "mini", panels: PANELS, start: true, card: true, account: ACCOUNT },
        ],
        "once, not twice",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a profile queued but not built at a restart is dropped: the next run writes its own configuration",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const stuck = botOn(r, {
      profile: { name: "mini" },
      // A state message the relay never answers holds the profile behind it, not built.
      submit: (real) => async (k, s, g) => {
        const d = decodeMessage(s);
        return d.ok && d.value.header.kind === 8 ? undefined : real(k, s, g);
      },
    });
    let b = stuck;
    try {
      await stuck.outbox.queue(r.channel, { kind: 8, content: "{}" }); // never reaches the relay: the wrapper holds it
      stuck.connection.start();
      await stuck.until(() => stuck.queued().some((i) => i.kind === KIND_PROFILE && !i.built));
      await stuck.stop();
      b = botOn(r, { profile: { name: "studio" } });
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 1);
      await b.until(() => b.queued().length === 0);
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await settled(r, b);
      assert.deepEqual(
        (await profiles(r)).map((p) => p.body),
        [{ name: "studio", panels: PANELS, start: true, card: true }],
        "the earlier run's name never lands",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "the relay module wires the writer: a provider built from the entry writes its profile, with its account, its models and its folders",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const context = {
      variables: {
        RELAY_ADDRESS: `127.0.0.1:${r.port}`,
        RELAY_KEY: Buffer.from(r.relayKey).toString("hex"),
        RELAY_OWNER: Buffer.from(r.alice.id).toString("hex"),
        PARDNER_BOT_HANDLE: "wired",
      },
      configDir: r.dir,
      scratchDir: join(r.dir, "uploads"),
    } as unknown as ChatContext;
    const provider = await relayChat().build(context);
    try {
      // The core is told of the catch-up in a step after every part took the first rest.
      let told = false;
      await provider.start({
        caughtUp: async () => {
          told = true;
        },
      } as unknown as ChatInbound);
      provider.agentAccount?.(ACCOUNT); // before the first rest: the first profile holds them
      provider.agentModels?.(LIST);
      await waitFor(async () => told);
      // A profile written at that rest is in the outbox by now: the relay takes it before this ends.
      // It also resolves when its signal ends the wait, with the write still untaken.
      const limit = AbortSignal.timeout(20_000);
      await provider.flushed?.(limit);
      assert.equal(limit.aborted, false, "the relay took what was queued");
      assert.equal((await profiles(r)).length, 0, "the first profile waits for the folder scan");
      provider.agentFolders?.(["app", "app/api"], "/work");
      await waitFor(async () => (await profiles(r)).length === 1);
      assert.deepEqual((await profiles(r))[0]?.body, {
        panels: PANELS,
        start: true,
        card: true,
        name: "wired",
        account: ACCOUNT,
        models: WIRE,
        folders: ["app", "app/api"],
        root: "/work",
        version: installedVersion(),
      });
    } finally {
      await provider.stop();
      await provider.close();
      await r.stop();
    }
  },
);

async function waitFor(done: () => Promise<boolean>) {
  for (
    const end = Date.now() + 20_000;
    !(await done());
    await new Promise((s) => setTimeout(s, 25))
  )
    assert.ok(Date.now() < end, "waited for what never came");
}

/** An entry whose value the codec refuses: `profileModels` leaves it out and the list comes out empty. */
const REFUSED = model("v".repeat(129));

test(
  "a list whose every entry the codec refuses is no list: a fresh bot writes none, a bot with a carried list keeps it",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
    try {
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 1);
      b.profile?.models([REFUSED]);
      time.advance(INTERVAL);
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await settled(r, b);
      assert.equal((await profiles(r)).length, 1, "no list known is no difference, never `[]`");
      b.profile?.models(LIST);
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 2);
      b.profile?.models([REFUSED]); // the carried list stays within the run too
      time.advance(INTERVAL);
      await r.send({ kind: 1 }, { text: "a second push the bot reads to rest" });
      await settled(r, b);
      assert.equal((await profiles(r)).length, 2);
      await b.stop();

      b = botOn(r, { profile: { name: "studio" }, profileClock: time.clock });
      b.connection.start();
      b.profile?.models([REFUSED]);
      await b.until(async () => (await profiles(r)).length === 3);
      assert.deepEqual((await profiles(r))[2]?.body, {
        name: "studio",
        panels: PANELS,
        start: true,
        card: true,
        models: WIRE,
      });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "an account the codec refuses is left out of the profile and the models still go",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
    try {
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 1);
      b.profile?.account({ name: "a".repeat(257), plan: null });
      b.profile?.models(LIST);
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual((await profiles(r))[1]?.body, {
        name: "mini",
        panels: PANELS,
        start: true,
        card: true,
        models: WIRE,
      });
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a profile the store failed to take is queued again at the next tick, not a minute later",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
    let failed = false;
    const queue = b.outbox.queue.bind(b.outbox);
    b.outbox.queue = async (...args) => {
      if (failed) return queue(...args);
      failed = true;
      throw new Error("disk full");
    };
    try {
      b.connection.start();
      await b.until(() =>
        b.lines.some((l) => l.includes("the store did not write the bot's profile")),
      );
      assert.equal((await profiles(r)).length, 0);
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await b.until(async () => (await profiles(r)).length === 1);
      assert.equal(time.waiting(), 0, "nothing was written, so no minute is counted");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a store that keeps failing gets one retry at the next tick, then one attempt and one line a minute",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
    let attempts = 0;
    b.outbox.queue = async () => {
      attempts += 1;
      throw new Error("disk full");
    };
    const failures = () =>
      b.lines.filter((l) => l.includes("the store did not write the bot's profile")).length;
    try {
      b.connection.start();
      await b.until(() => failures() === 1);
      await r.send({ kind: 1 }, { text: "a push the bot reads to rest" });
      await b.until(() => attempts === 2); // the retry at the next tick, not a minute later
      for (let i = 0; i < 3; i += 1) {
        await r.send({ kind: 1 }, { text: "another push" });
        await settled(r, b);
      }
      assert.equal(attempts, 2, "the minute holds every later tick");
      assert.equal(failures(), 1, "the retry's own rejection adds no line");
      time.advance(INTERVAL);
      await b.until(() => attempts === 3);
      assert.equal(failures(), 2, "one line for the attempt of the next minute");
      for (let i = 0; i < 2; i += 1) {
        await r.send({ kind: 1 }, { text: "another push" });
        await settled(r, b);
      }
      assert.equal(attempts, 3, "and a new minute begins at that attempt");
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test("after a stop a change holds no timer and writes nothing", DARWIN, async () => {
  const r = await rig({ space: true });
  const time = stepClock();
  const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
  try {
    b.connection.start();
    await b.until(async () => (await profiles(r)).length === 1);
    b.profile?.stop();
    b.profile?.models([model("a")]);
    b.profile?.account(ACCOUNT);
    assert.equal(time.waiting(), 0, "a held write after the stop would start a wait");
    time.advance(INTERVAL);
    b.profile?.models([model("b")]);
    await settled(r, b);
    assert.equal((await profiles(r)).length, 1);
    assert.deepEqual(b.queued(), [], "nothing is queued after the stop either");
  } finally {
    await b.stop();
    await r.stop();
  }
});

for (const order of ["account first", "models first"] as const) {
  test(
    `a connect more than a minute after the start tells ${order} and writes one profile with both`,
    DARWIN,
    async () => {
      const r = await rig({ space: true });
      const time = stepClock();
      const b = botOn(r, { profile: { name: "mini" }, profileClock: time.clock });
      try {
        b.connection.start();
        await b.until(async () => (await profiles(r)).length === 1);
        time.advance(INTERVAL); // the minute is over when the session connects
        // The two calls of one synchronous block, as the connect makes them (session.ts).
        if (order === "account first") {
          b.profile?.account(ACCOUNT);
          b.profile?.models(LIST);
        } else {
          b.profile?.models(LIST);
          b.profile?.account(ACCOUNT);
        }
        await b.until(async () => (await profiles(r)).length === 2);
        for (let i = 0; i < 3; i++) {
          time.advance(INTERVAL);
          await r.send({ kind: 1 }, { text: `a quiet push ${i}` });
          await settled(r, b);
        }
        const held = await profiles(r);
        assert.equal(held.length, 2, "the start's, and one for the connect");
        assert.deepEqual(held[1]?.body, {
          name: "mini",
          panels: PANELS,
          start: true,
          card: true,
          account: ACCOUNT,
          models: WIRE,
        });
      } finally {
        await b.stop();
        await r.stop();
      }
    },
  );
}

test(
  "the version and the build ride the profile; a new version is written over the old one, an unchanged pair is not written again",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    let b = botOn(r, {
      profile: { name: "mini", version: "0.17.0", build: "abcdef0" },
      profileClock: time.clock,
    });
    try {
      b.connection.start();
      await b.rested();
      await b.until(async () => (await profiles(r)).length === 1);
      assert.deepEqual((await profiles(r))[0]?.body, {
        name: "mini",
        panels: PANELS,
        start: true,
        card: true,
        version: "0.17.0",
        build: "abcdef0",
      });
      await b.stop();

      b = botOn(r, {
        profile: { name: "mini", version: "0.17.0", build: "abcdef0" },
        profileClock: time.clock,
      });
      b.connection.start();
      await b.rested();
      await settled(r, b);
      assert.equal((await profiles(r)).length, 1, "the same pair, nothing to write");
      await b.stop();

      time.advance(INTERVAL);
      b = botOn(r, { profile: { name: "mini", version: "0.18.0" }, profileClock: time.clock });
      b.connection.start();
      await b.until(async () => (await profiles(r)).length === 2);
      assert.deepEqual(
        (await profiles(r))[1]?.body,
        { name: "mini", panels: PANELS, start: true, card: true, version: "0.18.0" },
        "a release carries no build",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);

test(
  "a version or a build the codec refuses is left out, and the bot keeps its name, models and panels",
  DARWIN,
  async () => {
    const r = await rig({ space: true });
    const time = stepClock();
    const b = botOn(r, {
      profile: { name: "mini", version: "not a version", build: "ABCDEF0" },
      profileClock: time.clock,
    });
    try {
      b.connection.start();
      await b.rested();
      b.profile?.models(LIST);
      await b.until(async () => (await profiles(r)).length >= 1);
      time.advance(INTERVAL);
      await b.until(async () => (await profiles(r)).some((p) => p.body.models !== undefined));
      for (const { body } of await profiles(r)) {
        assert.equal(body.version, undefined);
        assert.equal(body.build, undefined);
        assert.deepEqual(body.panels, PANELS, "the panels went");
        assert.equal(body.start, true, "the bot says it reads a thread's start");
      }
      assert.deepEqual(
        (await profiles(r)).at(-1)?.body.models,
        WIRE,
        "the models went with the bad version left out",
      );
    } finally {
      await b.stop();
      await r.stop();
    }
  },
);
