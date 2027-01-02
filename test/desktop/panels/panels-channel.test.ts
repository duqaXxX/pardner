/**
 * The hidden Panels channel: which channel a request goes
 * to, when one that exists is reused and when one is made, and the check before each request. The
 * reading is the real fold; the link's four answers are stand-ins that record their calls.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Results } from "../../../app/host-interface.ts";
import {
  holdsOnlyPanelMessages,
  PANELS_WORDS,
  panelsChannel,
} from "../../../app/pages/panels/exchange/panels-channel.ts";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  emptyReading,
  setOwn,
  takeArrangement,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { hexOf, messageView } from "../reading/fixtures.ts";

const NAMED = hexOf(0x50, 32);
const OTHER = hexOf(0x51, 32);
const MADE = hexOf(0x52, 32);
const PERSON = 9;
const BOT = 0x0b;

type Create = Results["channels:create"];
const created = (channel: string): Create => ({ is: "created", channel });
const refused = (why: string): Create => ({ is: "refused", why });
const channelResult = (channel: string) => ({ is: "channel", channel });
const unavailable = (sentence: string) => ({ is: "unavailable", sentence });

interface Options {
  current?: boolean;
  panels?: string;
  alone?: string[];
  found?: string[];
}

function rig(options: Options = {}) {
  let state = setOwn(emptyReading(), new Set([hexOf(PERSON, 32)]), new Set([hexOf(BOT, 32)]));
  const calls = {
    created: [] as { name: string; quiet?: boolean }[],
    written: [] as string[],
    asked: [] as string[],
    read: [] as string[],
    alone: new Set(options.alone ?? []),
    found: options.found ?? [],
    creations: [created(MADE)] as Create[],
    writeFails: false,
    readFails: false,
    unreadable: new Set<string>(),
    /** What each further page of a history delivers, newest first. */
    pages: [] as (() => void)[],
    whileFound: undefined as (() => void) | undefined,
    gate: undefined as Promise<void> | undefined,
  };
  const late = new Set<string>();
  const channel = panelsChannel({
    host: {
      async createChannel(argument) {
        calls.created.push(argument);
        await calls.gate;
        return calls.creations.shift() ?? refused("busy");
      },
      async arrange({ act }) {
        assert.equal(act.is, "panels");
        if (calls.writeFails) throw new Error("not written");
        if (act.is === "panels") calls.written.push(act.channel);
        return { is: "queued", name: hexOf(1, 16) };
      },
      async aloneIn({ channel }) {
        return calls.alone.has(channel);
      },
      async ownAloneNamed({ name }) {
        calls.asked.push(name);
        calls.whileFound?.();
        return calls.found;
      },
    },
    reading: {
      snapshot: () => ({ reading: state, history: undefined as never }),
      pages: {
        async loadChannel(id, enough) {
          calls.read.push(id);
          if (calls.readFails || calls.unreadable.has(id)) return false;
          while (calls.pages.length > 0 && !enough()) calls.pages.shift()?.();
          return true;
        },
      },
    },
    late: () => late,
    retryMs: 1,
  });
  const tell = (panels: string | null, current = true) => {
    state = takeArrangement(state, {
      sections: [],
      panels,
      current,
      behind: false,
    });
  };
  tell(options.panels ?? null, options.current ?? true);

  /** A message of `channel` as the link delivers it. */
  function put(
    to: string,
    position: number,
    row: RowName,
    content: unknown,
    more: { sender?: number; re?: [number, number]; bot?: number } = {},
  ) {
    const view = messageView({
      row,
      position,
      sender: more.sender ?? PERSON,
      name: position,
      ...(content !== undefined && { text: content }),
      ...(more.re && { re: more.re }),
      ...(more.bot !== undefined && { to: more.bot }),
    });
    state = takeViews(state, [{ ...view, channel: Buffer.from(to, "hex") }]);
    return { device: hexOf(more.sender ?? PERSON, 32), name: hexOf(position, 16) };
  }
  /** A panel's request, its bot's start and answer and another device's request, the whole traffic of a Panels channel. */
  function traffic(to: string) {
    put(to, 1, "control", { panel: "files" }, { bot: BOT });
    put(to, 2, "started", {}, { sender: BOT, re: [PERSON, 1] });
    put(to, 3, "control-answer", { markdown: "" }, { sender: BOT, re: [BOT, 2] });
    put(to, 4, "control", { do: "open", path: "a" }, { sender: 0x0c, bot: BOT });
  }
  /** The name of a channel: the only message of a channel not shown. */
  const name = (to: string, position = 0) => put(to, position, "channel-name", { name: "panels" });
  const bind = (to: string) =>
    put(
      to,
      8,
      "channel",
      {
        folder: "/srv/code/demo",
        state: "usable",
        defaults: { model: "m", effort: "e", mode: "normal" },
        working: [],
      },
      { sender: BOT },
    );
  const drop = (to: string) => {
    state = takeViews(state, [
      { do: "deletion", channel: Buffer.from(to, "hex"), scope: "channel", covered: [] },
    ]);
  };
  return {
    panels: channel,
    calls,
    late,
    tell,
    put,
    traffic,
    name,
    bind,
    drop,
    held: (id: string) => state.channels.get(id),
  };
}

test("the channel the arrangement names is used while the person is alone", async () => {
  const r = rig({ panels: NAMED, alone: [NAMED] });
  assert.deepEqual(await r.panels.target(), channelResult(NAMED));
  assert.deepEqual(r.calls.created, []);
  assert.deepEqual(r.calls.written, [], "the field already names it");
});

test("a channel with another member is left, and a new one is made quiet and named", async () => {
  const r = rig({ panels: NAMED });
  assert.deepEqual(await r.panels.target(), channelResult(MADE));
  assert.deepEqual(r.calls.created, [{ name: "panels", quiet: true }]);
  assert.deepEqual(r.calls.written, [MADE]);
});

test("with no field the channel is made once, and named again until the field comes back", async () => {
  const r = rig();
  const first = await r.panels.target();
  r.calls.alone.add(MADE);
  const second = await r.panels.target();
  assert.deepEqual([first, second], [channelResult(MADE), channelResult(MADE)]);
  assert.equal(r.calls.created.length, 1);
  assert.deepEqual(r.calls.written, [MADE, MADE]);
  r.tell(MADE);
  await r.panels.target();
  assert.equal(r.calls.written.length, 2, "named: nothing to write");
});

test("the arrangement's channel wins over the one this Mac made", async () => {
  const r = rig({ alone: [MADE, NAMED] });
  await r.panels.target();
  r.tell(NAMED);
  assert.deepEqual(await r.panels.target(), channelResult(NAMED));
  assert.equal(r.calls.created.length, 1, "none is made again");
});

test("nothing is made, sought or reused before every change of the arrangement is read", async () => {
  const r = rig({ current: false, alone: [OTHER], found: [OTHER] });
  assert.deepEqual(await r.panels.target(), unavailable(PANELS_WORDS.notRead));
  assert.deepEqual([r.calls.created, r.calls.asked, r.calls.written], [[], [], []]);
});

test("a known channel is used before every change of the arrangement is read, and not written", async () => {
  const r = rig({ current: false, panels: NAMED, alone: [NAMED] });
  assert.deepEqual(await r.panels.target(), channelResult(NAMED));
  assert.deepEqual(r.calls.written, []);
});

test("a busy creation is asked again", async () => {
  const r = rig();
  r.calls.creations = [refused("busy"), refused("busy"), created(MADE)];
  assert.deepEqual(await r.panels.target(), channelResult(MADE));
  assert.equal(r.calls.created.length, 3);
});

test("a creation that stays busy is asked five times; any other failure once", async () => {
  const r = rig();
  r.calls.creations = [];
  assert.deepEqual(await r.panels.target(), unavailable(PANELS_WORDS.notMade));
  assert.equal(r.calls.created.length, 5);
  for (const outcome of [refused("not-ready"), { is: "ended" } as const]) {
    r.calls.created.length = 0;
    r.calls.creations = [outcome];
    assert.deepEqual(await r.panels.target(), unavailable(PANELS_WORDS.notMade));
    assert.equal(r.calls.created.length, 1);
  }
});

test("a creation not saved gives the sentence and its channel is never used", async () => {
  const r = rig();
  r.calls.creations = [{ is: "not-saved", channel: MADE }];
  assert.deepEqual(await r.panels.target(), unavailable(PANELS_WORDS.notMade));
  r.calls.alone.add(MADE);
  assert.equal(await r.panels.allows(MADE), false);
  r.calls.creations = [created(OTHER)];
  assert.deepEqual(await r.panels.target(), channelResult(OTHER));
  assert.deepEqual(r.calls.written, [OTHER]);
});

test("calls that overlap make one channel", async () => {
  const r = rig();
  let open = () => {};
  r.calls.gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const both = Promise.all([r.panels.target(), r.panels.target()]);
  open();
  assert.deepEqual(await both, [channelResult(MADE), channelResult(MADE)]);
  assert.equal(r.calls.created.length, 1);
});

test("a write that fails leaves the channel usable, and the next call writes it", async () => {
  const r = rig();
  r.calls.writeFails = true;
  assert.deepEqual(await r.panels.target(), channelResult(MADE));
  r.calls.alone.add(MADE);
  r.calls.writeFails = false;
  await r.panels.target();
  assert.deepEqual(r.calls.written, [MADE]);
  assert.equal(r.calls.created.length, 1);
});

test("a channel the person is alone in, of the Panels shape, is reused and named", async () => {
  const r = rig({ alone: [OTHER], found: [OTHER] });
  assert.deepEqual(await r.panels.target(), channelResult(OTHER));
  assert.deepEqual(r.calls.created, []);
  assert.deepEqual(r.calls.written, [OTHER]);
  assert.deepEqual(r.calls.asked, ["panels"]);
  assert.deepEqual(r.calls.read, [], "a channel with no message read has none");
  assert.equal(await r.panels.allows(OTHER), true);
});

test("a channel with only its name is read before it is chosen", async () => {
  const r = rig({ alone: [OTHER], found: [OTHER] });
  r.name(OTHER);
  r.calls.pages = [() => r.traffic(OTHER)];
  assert.deepEqual(await r.panels.target(), channelResult(OTHER));
  assert.deepEqual(r.calls.read, [OTHER]);
});

test("a channel holding only panel requests and their answers is reused", async () => {
  const r = rig({ alone: [OTHER], found: [OTHER] });
  r.traffic(OTHER);
  assert.deepEqual(await r.panels.target(), channelResult(OTHER));
  assert.deepEqual(r.calls.created, []);
});

test("only a channel's name is no ordinary message", () => {
  const r = rig();
  const only = (row: RowName, byte: number) => {
    const channel = hexOf(byte, 32);
    r.put(channel, 1, row, row === "channel-name" ? { name: "panels" } : {});
    const held = r.held(channel);
    assert.ok(held);
    return holdsOnlyPanelMessages(held, new Set());
  };
  assert.equal(only("channel-name", 0x7e), true);
  for (const [at, row] of (["profile", "person", "device", "sidebar"] as const).entries())
    assert.equal(only(row, 0x60 + at), false, row);
});

for (const [what, row, sender, content] of [
  ["a text of the person", "prompt", PERSON, { text: "hello" }],
  ["a set of the person", "control", PERSON, { do: "set", model: "opus" }],
  ["a line of a bot", "text", BOT, { markdown: "hi" }],
  ["a state of a bot", "channel", BOT, { folder: "/srv" }],
  ["a body that did not open", "prompt", PERSON, undefined],
] as const)
  test(`a channel with ${what} is not taken over`, async () => {
    const r = rig({ alone: [OTHER], found: [OTHER] });
    r.traffic(OTHER);
    r.put(OTHER, 9, row, content, { sender });
    assert.deepEqual(await r.panels.target(), channelResult(MADE));
    assert.deepEqual(r.calls.written, [MADE]);
    assert.deepEqual(r.calls.read, [], "what the reading holds already rules it out");
  });

test("a channel with a bot bound is not taken, and not read", async () => {
  const r = rig({ alone: [OTHER], found: [OTHER] });
  r.bind(OTHER);
  assert.equal(r.held(OTHER)?.bound.size, 1);
  assert.deepEqual(await r.panels.target(), channelResult(MADE));
  assert.deepEqual(r.calls.read, []);
});

test("a hand made channel is left when its ordinary message is in the history, read no further", async () => {
  const r = rig({ alone: [OTHER], found: [OTHER] });
  r.name(OTHER, 9);
  let older = 0;
  r.calls.pages = [() => r.put(OTHER, 5, "prompt", { text: "my notes" }), () => older++];
  assert.deepEqual(await r.panels.target(), channelResult(MADE));
  assert.equal(older, 0);
});

test("an ordinary message of an older page counts after panel traffic of a newer one", async () => {
  const r = rig({ alone: [OTHER], found: [OTHER] });
  r.name(OTHER, 9);
  r.calls.pages = [() => r.traffic(OTHER), () => r.put(OTHER, 0, "prompt", { text: "my notes" })];
  assert.deepEqual(await r.panels.target(), channelResult(MADE));
});

test("a channel whose history cannot be read is neither taken nor replaced", async () => {
  const r = rig({ alone: [OTHER], found: [OTHER] });
  r.name(OTHER);
  r.calls.readFails = true;
  assert.deepEqual(await r.panels.target(), unavailable(PANELS_WORDS.notRead));
  assert.deepEqual([r.calls.created, r.calls.written], [[], []]);
  r.calls.readFails = false;
  assert.deepEqual(await r.panels.target(), channelResult(OTHER));
});

test("an unreadable candidate does not end the search; with none taken, no channel is made", async () => {
  const [first, second] = [hexOf(0x61, 32), hexOf(0x62, 32)];
  const r = rig({ alone: [first, second], found: [second, first] });
  r.name(first);
  r.name(second);
  r.calls.unreadable.add(first);
  assert.deepEqual(await r.panels.target(), channelResult(second));
  assert.deepEqual(r.calls.read, [first, second]);

  const alone = rig({ alone: [first, second], found: [first, second] });
  alone.name(first);
  alone.put(second, 1, "prompt", { text: "notes" });
  alone.calls.unreadable.add(first);
  assert.deepEqual(await alone.panels.target(), unavailable(PANELS_WORDS.notRead));
  assert.deepEqual(alone.calls.created, []);
});

test("a candidate joined by a member during its read is not taken", async () => {
  const r = rig({ alone: [OTHER], found: [OTHER] });
  r.name(OTHER);
  r.calls.pages = [() => r.calls.alone.clear()];
  assert.deepEqual(await r.panels.target(), channelResult(MADE));
  assert.deepEqual(r.calls.written, [MADE]);
});

test("a candidate deleted during its read is not taken", async () => {
  const r = rig({ alone: [OTHER], found: [OTHER] });
  r.name(OTHER);
  r.calls.pages = [() => r.drop(OTHER)];
  assert.deepEqual(await r.panels.target(), channelResult(MADE));
});

test("the lowest id of two is the one every Mac chooses", async () => {
  const [low, high] = [hexOf(0x61, 32), hexOf(0x62, 32)];
  for (const found of [
    [high, low],
    [low, high],
  ]) {
    const r = rig({ alone: found, found });
    assert.deepEqual(await r.panels.target(), channelResult(low));
  }
});

test("a candidate with another member, or a bot bound, gives way", async () => {
  const joined = rig({ found: [OTHER] });
  assert.deepEqual(await joined.panels.target(), channelResult(MADE));
  const [bound, free] = [hexOf(0x61, 32), hexOf(0x62, 32)];
  const r = rig({ alone: [bound, free], found: [bound, free] });
  r.bind(bound);
  assert.deepEqual(await r.panels.target(), channelResult(free));
  assert.deepEqual(r.calls.created, []);
});

test("an answer to a request that was deleted is panel traffic; to another it is not", async () => {
  const stray = rig({ alone: [OTHER], found: [OTHER] });
  stray.put(OTHER, 1, "control-answer", {}, { sender: BOT, re: [BOT, 7] });
  assert.deepEqual(await stray.panels.target(), channelResult(MADE));

  const r = rig({ alone: [OTHER], found: [OTHER] });
  r.put(OTHER, 1, "started", {}, { sender: BOT, re: [PERSON, 7] });
  r.put(OTHER, 2, "control-answer", {}, { sender: BOT, re: [BOT, 1] });
  // The request this window deleted, and its start, which the deletion may have taken from the reading.
  r.late.add(refKey({ device: hexOf(PERSON, 32), name: hexOf(7, 16) }));
  r.late.add(refKey({ device: hexOf(BOT, 32), name: hexOf(1, 16) }));
  assert.deepEqual(await r.panels.target(), channelResult(OTHER));
  assert.deepEqual(r.calls.created, []);
});

test("an ordinary message the reading takes while the link answers is seen", async () => {
  const r = rig({ alone: [OTHER, MADE], found: [OTHER] });
  r.calls.whileFound = () => r.put(OTHER, 1, "prompt", { text: "my notes" });
  assert.deepEqual(await r.panels.target(), channelResult(MADE));
});

test("a request may go only to the named channel, or the one this Mac used, while alone", async () => {
  const r = rig({ panels: NAMED, alone: [NAMED, OTHER] });
  assert.equal(await r.panels.allows(NAMED), true);
  assert.equal(await r.panels.allows(OTHER), false, "no Panels channel");
  r.calls.alone = new Set([OTHER]);
  assert.equal(await r.panels.allows(NAMED), false, "a member joined");

  const made = rig({ alone: [MADE] });
  await made.panels.target();
  assert.equal(await made.panels.allows(MADE), true, "before the arrangement names it");
});

test("a link that cannot answer is a no, and never a reason to make a channel", async () => {
  const failing = panelsChannel({
    host: {
      createChannel: async () => assert.fail("a channel was made"),
      arrange: async () => assert.fail("a field was written"),
      aloneIn: async () => Promise.reject(new Error("gone")),
      ownAloneNamed: async () => Promise.reject(new Error("gone")),
    },
    reading: {
      snapshot: () => ({
        reading: takeArrangement(emptyReading(), { sections: [], current: true, panels: NAMED }),
        history: undefined as never,
      }),
    },
    late: () => new Set(),
  });
  assert.deepEqual(await failing.target(), unavailable(PANELS_WORDS.notRead));
  assert.equal(await failing.allows(NAMED), false);
});

test("an answer to a panel's request of another device, or one another bot started, is panel traffic", () => {
  const r = rig();
  const held = (byte: number, sender: number, bot: number) => {
    const channel = hexOf(byte, 32);
    r.put(channel, 1, "control", { panel: "files" }, { sender, bot: BOT });
    r.put(channel, 2, "started", {}, { sender: bot, re: [sender, 1] });
    r.put(channel, 3, "control-answer", { markdown: "" }, { sender: bot, re: [bot, 2] });
    r.put(channel, 4, "not-run", {}, { sender: bot, re: [sender, 1] });
    const read = r.held(channel);
    assert.ok(read);
    return holdsOnlyPanelMessages(read, new Set());
  };
  // A request of an earlier pairing of this Mac, which the reading takes for no request of its own.
  assert.equal(held(0x61, 0x0c, BOT), true);
  assert.equal(held(0x62, PERSON, 0x08), true);
});
