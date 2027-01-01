/**
 * The requests of `channels.ts` (P1 design 2.6, 2.7, 3.1) over the real driver and a link that says
 * what each test scripts: what each hands the link and what it answers: the outbox,
 * the hand-off of a send and the search.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, test } from "node:test";
import type { ArgOf, ChannelsState, LinkChannel, Results } from "../../../app/host-interface.ts";
import { createChannels } from "../../../app/link/channels.ts";
import type { RelayConnection } from "../../../app/link/connection.ts";
import { Hub } from "../../../app/link/hub.ts";
import type { LinkHooks, PairingCore } from "../../../app/link/pairing.ts";
import type { ToMain } from "../../../app/link-wire.ts";
import type { AppEffect, AppOutbox } from "../../../src/protocol/index.ts";
import { head } from "../../../src/protocol/items.ts";
import { filled, hexOf } from "../reading/fixtures.ts";
import { connection, scripted, stopAll, TurnedClock } from "./driver-rig.ts";

afterEach(stopAll);

const emptyOutbox: AppOutbox = { pending: null, channels: [] };
const write: AppEffect = { do: "write", outbox: emptyOutbox };
const channel = hexOf(1, 32);
const bot = hexOf(2, 32);
const ref = { device: hexOf(3, 32), name: hexOf(4, 16) };
const refBytes = { device: filled(3, 32), name: filled(4, 16) };
const name = filled(5, 16);
const queued = () => ({ name, effects: [write] });

type Script = Parameters<typeof scripted>[0];

/**
 * The handlers over a started connection whose link answers as `script` says, and as `asks` says of the question before writing
 * beside a thread at work. `ask` calls one request, `states` holds what `link:channels` said, and `none` is a pairing with no connection.
 */
function linked(script: Script = {}, asks = () => true) {
  const link = scripted({ start: () => [{ do: "wake", at: 1000 }], ...script });
  const states: ChannelsState[] = [];
  const hub = new Hub((message: ToMain) => {
    if (message.is === "event" && message.event === "link:channels")
      states.push(message.payload as ChannelsState);
  });
  let hooks: LinkHooks = {};
  let running: RelayConnection | undefined;
  const made = connection({
    // A getter of the link is no call: the script's proxy would answer a function for it.
    makeLink: () =>
      new Proxy(link.makeLink(), {
        get: (target, name) => (name === "askBeside" ? asks() : Reflect.get(target, name)),
      }),
    machine: new TurnedClock(),
    heard: (event) => hooks.heard?.(event),
  });
  const { handlers } = createChannels({
    env: { hub },
    connection: () => running,
    platform: () => made.device.platform,
    use: (added: LinkHooks) => {
      hooks = added;
    },
  } as unknown as PairingCore);
  running = made.connection;
  running.start();

  type Asked = Extract<LinkChannel, keyof typeof handlers>;
  const ask = <K extends Asked>(request: K, argument: ArgOf<K>) =>
    (handlers[request] as (a: ArgOf<K>, window: number) => Results[K] | Promise<Results[K]>)(
      argument,
      1,
    );
  /** The arguments of the first call of `method`. */
  const given = (method: string) => link.calls.find((call) => call.name === method)?.args;
  const none = () => {
    running = undefined;
  };
  /** As the pairing stops one: the connection and the hook in one turn. */
  const stop = () => {
    const stopped = made.connection.stop();
    hooks.stopped?.();
    return stopped;
  };
  return { ask, given, link, states, none, stop, store: made.store, made };
}

// MARK: the outbox's requests

const OUTBOX = [
  ["channels:send", { message: { is: "text", channel, text: "hi", files: [] } }, "send"],
  ["channels:set-name", { what: "channel", target: channel, text: "general" }, "setName"],
  ["channels:delete-messages", { channel, targets: [ref] }, "deleteMessages"],
  ["channels:delete", { channel }, "deleteChannel"],
  ["profile:set", { name: "Alice" }, "setProfile"],
  ["sections:arrange", { act: { is: "remove", section: hexOf(6, 16) } }, "arrange"],
] as const;

for (const [request, argument, method] of OUTBOX) {
  test(`${request} answers queued with the item's name in hex`, async () => {
    const { ask } = linked({ [method]: queued });
    assert.deepEqual(await ask(request, argument as never), { is: "queued", name: hexOf(5, 16) });
  });

  test(`${request} answers the link's refusal`, async () => {
    const { ask } = linked({ [method]: () => "not-ready" });
    assert.deepEqual(await ask(request, argument as never), { is: "refused", why: "not-ready" });
  });

  test(`${request} answers not-saved when the write that holds it fails`, async () => {
    const { ask, store } = linked({ [method]: queued });
    store.writeOutbox = () => {
      throw new Error("the disk is full");
    };
    assert.deepEqual(await ask(request, argument as never), { is: "not-saved" });
  });

  test(`${request} answers ended with no connection, and after one stopped`, async () => {
    const none = linked({ [method]: queued });
    none.none();
    assert.deepEqual(await none.ask(request, argument as never), { is: "ended" });
    const stopped = linked({ [method]: queued });
    await stopped.stop();
    assert.deepEqual(await stopped.ask(request, argument as never), { is: "ended" });
    assert.equal(stopped.given(method), undefined);
  });
}

test("a message reaches the link and its outbox write is made in the request's own turn", async () => {
  const { ask, link } = linked({ send: queued });
  const answer = ask("channels:send", {
    message: { is: "text", channel, text: "hi", files: [] },
  });
  // Before anything is awaited: sends keep the order they were asked in (#320).
  assert.deepEqual(link.names(), ["start", "send", "written"]);
  await answer;
});

test("a message is the writers' draft, with each file's bytes, type and name", async () => {
  const { ask, given } = linked({ send: queued });
  const files = [
    { bytes: new Uint8Array([1, 2, 3]), type: "image/png", name: "image-1.png" },
    { bytes: new Uint8Array([255]), type: "application/pdf", name: "résumé.pdf" },
  ];
  await ask("channels:send", {
    message: {
      is: "prompt",
      channel,
      bot,
      thread: ref,
      text: "look",
      files,
      images: [{ name: "image-1.png" }],
    },
  });
  const sha256 = createHash("sha256")
    .update(new Uint8Array([1, 2, 3]))
    .digest("hex");
  assert.deepEqual(given("send")?.slice(0, 2), [
    filled(1, 32),
    {
      ...head("prompt"),
      to: filled(2, 32),
      thread: refBytes,
      content: `{"text":"look","images":[{"sha256":"${sha256}","name":"image-1.png"}]}`,
      files,
    },
  ]);
});

test("a prompt carries beside while the person does not ask to be asked (#682), each send read as it is then; nothing else does", async () => {
  let asks = true;
  const { ask, link } = linked({ send: queued }, () => asks);
  const contents = () =>
    link.calls
      .filter((call) => call.name === "send")
      .map((call) => (call.args[1] as { content: string }).content);
  const prompt = { is: "prompt" as const, channel, bot, text: "go", files: [] };
  await ask("channels:send", { message: prompt });
  asks = false;
  await ask("channels:send", { message: prompt });
  await ask("channels:send", { message: { ...prompt, thread: ref } });
  await ask("channels:send", { message: { is: "text", channel, text: "hi", files: [] } });
  await ask("channels:send", {
    message: { is: "reply", channel, request: ref, answer: { type: "hold", send: true } },
  });
  asks = true;
  await ask("channels:send", { message: prompt });
  assert.deepEqual(contents(), [
    '{"text":"go"}',
    '{"text":"go","beside":true}',
    '{"text":"go","beside":true}',
    '{"markdown":"hi"}',
    '{"answer":{"type":"hold","send":true}}',
    '{"text":"go"}',
  ]);
});

test("a message the writers refuse reaches no link", async () => {
  const { ask, given } = linked({ send: queued });
  const prompt = { is: "prompt" as const, channel, bot, files: [] };
  assert.deepEqual(
    await ask("channels:send", {
      message: { ...prompt, text: "x", images: [{ name: "gone.png" }] },
    }),
    { is: "refused", why: "bad-input" },
  );
  assert.deepEqual(
    await ask("channels:send", { message: { ...prompt, text: "é".repeat(500_000) } }),
    { is: "refused", why: "too-long" },
  );
  assert.equal(given("send"), undefined);
});

test("a name is a channel's or this device's (with no target)", async () => {
  const { ask, link } = linked({ setName: queued });
  await ask("channels:set-name", { what: "channel", target: channel, text: "docs" });
  await ask("channels:set-name", { what: "device", text: "Ada" });
  const calls = link.calls.filter((call) => call.name === "setName");
  assert.deepEqual(
    calls.map((call) => call.args.slice(0, 3)),
    [
      ["channel-name", filled(1, 32), "docs"],
      ["device", undefined, "Ada"],
    ],
  );
});

test("a person's name fits by the package's own rule", async () => {
  const { ask } = linked();
  const fits = (value: string) => ask("channels:person-name-fits", { name: value });
  assert.deepEqual(await Promise.all(["Ada", "José 🌍", "", " Ada", "ada@home"].map(fits)), [
    true,
    true,
    false,
    false,
    false,
  ]);
});

test("a profile's patch holds the edited fields alone", async () => {
  const { ask, link } = linked({ setProfile: queued });
  const picture = new Uint8Array([1, 2, 3]);
  await ask("profile:set", { name: "Ada" });
  await ask("profile:set", { picture });
  await ask("profile:set", { picture: "remove" });
  assert.deepEqual(
    link.calls.filter((call) => call.name === "setProfile").map((call) => call.args[0]),
    [{ name: "Ada" }, { icon: picture }, { icon: null }],
  );
});

test("a deletion names its channel and targets; an act on the sections takes the link's words", async () => {
  const { ask, given } = linked({
    deleteMessages: queued,
    deleteChannel: queued,
    arrange: queued,
  });
  await ask("channels:delete-messages", { channel, targets: [ref] });
  await ask("channels:delete", { channel });
  await ask("sections:arrange", { act: { is: "move", section: hexOf(6, 16) } });
  assert.deepEqual(given("deleteMessages")?.slice(0, 2), [filled(1, 32), [refBytes]]);
  assert.deepEqual(given("deleteChannel")?.[0], filled(1, 32));
  assert.deepEqual(given("arrange")?.[0], {
    type: "section-move",
    section: hexOf(6, 16),
    parent: null,
    before: null,
  });
});

// MARK: channels

test("whether the person is alone, and the channels so named, are the link's; none without a connection", async () => {
  const { ask, given, none } = linked({
    aloneIn: () => true,
    ownAloneNamed: () => [filled(1, 32), filled(2, 32)],
  });
  assert.equal(await ask("channels:alone", { channel }), true);
  assert.deepEqual(await ask("channels:own-alone-named", { name: "panels" }), [channel, bot]);
  assert.deepEqual(given("aloneIn"), [filled(1, 32)]);
  assert.deepEqual(given("ownAloneNamed"), ["panels"]);
  none();
  assert.equal(await ask("channels:alone", { channel }), false);
  assert.deepEqual(await ask("channels:own-alone-named", { name: "panels" }), []);
});

const made = filled(7, 32);
const creating = (of: number): AppEffect => ({ do: "creating", channel: filled(of, 32) });
const refused = (of: number): AppEffect => ({
  do: "channel-refused",
  channel: filled(of, 32),
  code: 3,
});
const creation = (...effects: AppEffect[]) => ({
  createChannel: () => ({ channel: made, effects: [write, ...effects] }),
});

test("a creation answers its channel, shows its row, and a refusal of it", async () => {
  const { ask, states, given } = linked(creation(creating(7), refused(7)));
  assert.deepEqual(await ask("channels:create", { name: "docs" }), {
    is: "created",
    channel: hexOf(7, 32),
  });
  assert.deepEqual(given("createChannel")?.[0], { name: "docs" });
  assert.equal(states[0]?.creating, hexOf(7, 32));
  assert.deepEqual(states.at(-1)?.refusal, { channel: hexOf(7, 32), code: 3 });
});

test("a creation's refusal, a failed write, and no connection each have their answer", async () => {
  const busy = linked({ createChannel: () => "busy" });
  assert.deepEqual(await busy.ask("channels:create", { name: "docs" }), {
    is: "refused",
    why: "busy",
  });
  const failing = linked(creation());
  failing.store.writeOutbox = () => {
    throw new Error("the disk is full");
  };
  assert.deepEqual(await failing.ask("channels:create", { name: "docs" }), {
    is: "not-saved",
    channel: hexOf(7, 32),
  });
  failing.none();
  assert.deepEqual(await failing.ask("channels:create", { name: "docs" }), { is: "ended" });
});

test("a quiet creation shows neither its row nor its refusal; another's effects show after it", async () => {
  const { ask, states } = linked(creation(creating(7), refused(7), refused(8)));
  await ask("channels:create", { name: "aside", quiet: true });
  assert.ok(states.every((state) => state.creating !== hexOf(7, 32)));
  assert.ok(states.every((state) => state.refusal?.channel !== hexOf(7, 32)));
  assert.deepEqual(states.at(-1)?.refusal, { channel: hexOf(8, 32), code: 3 });
});

test("a quiet creation whose write failed stays quiet", async () => {
  const { ask, states, store } = linked(creation(creating(7), refused(7)));
  store.writeOutbox = () => {
    throw new Error("the disk is full");
  };
  const answer = await ask("channels:create", { name: "aside", quiet: true });
  assert.equal((answer as { is: string }).is, "not-saved");
  assert.ok(states.every((state) => !state.creating && !state.refusal));
});

test("two quiet creations at once: what is held waits for the last one", async () => {
  let call = 0;
  const { ask, states } = linked({
    createChannel: () => {
      call++;
      const of = call === 1 ? 7 : 8;
      return { channel: filled(of, 32), effects: [write, creating(of), refused(of)] };
    },
  });
  await Promise.all([
    ask("channels:create", { name: "aside", quiet: true }),
    ask("channels:create", { name: "other", quiet: true }),
  ]);
  assert.ok(states.every((state) => !state.creating && !state.refusal));
});

/** A quiet creation the link refuses, with `creating(8)` heard while it is still unanswered. */
function heldWhile(of: ReturnType<typeof linked>) {
  const answer = of.ask("channels:create", { name: "aside", quiet: true });
  of.made.connection.networkUp();
  assert.equal(of.states.length, 0, "held until the creation is answered");
  return answer;
}
const holding = () => linked({ createChannel: () => "busy", networkUp: () => [creating(8)] });

test("a refused quiet creation lets what it held show", async () => {
  const of = holding();
  await heldWhile(of);
  assert.equal(of.states.at(-1)?.creating, hexOf(8, 32));
});

test("an effect held for a connection that stopped is dropped", async () => {
  const of = holding();
  const answer = heldWhile(of);
  const stopped = of.stop();
  await Promise.all([answer, stopped]);
  assert.ok(of.states.every((state) => !state.creating));
});

test("an acknowledged refusal leaves link:channels, with or without a connection", async () => {
  const item = { name: filled(2, 16), content: "{}", state: "refused", files: [] };
  const { ask, states, none } = linked({
    send: () => ({ name, effects: [{ do: "outbox", channel: filled(1, 32), items: [item] }] }),
  });
  await ask("channels:send", { message: { is: "text", channel, text: "hi", files: [] } });
  assert.equal(states.at(-1)?.undelivered[channel]?.length, 1);
  none();
  await ask("channels:acknowledge", { channel, names: [hexOf(2, 16)] });
  assert.deepEqual(states.at(-1)?.undelivered, {});
});

// MARK: files, history and search

test("a file is the link's, whole; a link that takes no get, or no connection, is ended", async () => {
  const bytes = new Uint8Array([9, 9]);
  const { ask, given, none } = linked({
    getBlob: () => ({ request: 7, effects: [{ do: "answer", request: 7, code: 0 }] }),
    openFile: () => ({ ok: true, value: bytes }),
  });
  const blob = hexOf(6, 32);
  assert.deepEqual(await ask("files:fetch", { channel, blob }), { is: "file", bytes });
  assert.deepEqual(given("getBlob")?.slice(0, 2), [filled(1, 32), filled(6, 32)]);
  none();
  assert.deepEqual(await ask("files:fetch", { channel, blob }), { is: "ended" });
});

test("history:drop, floor and page reach the link and are answered in the order asked", async () => {
  const { ask, link, given } = linked({
    drop: () => [refBytes],
    floor: () => 12,
    page: () => ({ page: 3, effects: [] }),
  });
  const answered: string[] = [];
  const noted = async (what: string, answer: unknown) => {
    const value = await answer;
    answered.push(what);
    return value;
  };
  const asks = [
    noted("drop", ask("history:drop", { channel, upTo: 5, keep: [ref] })),
    noted("floor", ask("history:floor", { channel, root: ref })),
    noted("page", ask("history:page", { channel })),
  ];
  assert.deepEqual(link.names(), ["start", "drop", "floor", "page"]);
  assert.deepEqual(await Promise.all(asks), [undefined, 12, { is: "asked", page: 3 }]);
  assert.deepEqual(answered, ["drop", "floor", "page"]);
  assert.deepEqual(given("drop"), [filled(1, 32), 5, [refBytes]]);
  assert.deepEqual(given("floor"), [filled(1, 32), refBytes, undefined]);
  assert.deepEqual([given("page")?.[0], given("page")?.[2]], [filled(1, 32), undefined]);
});

test("the channel read without its `Done` threads and a drop with no `upTo` reach the link as they are", async () => {
  const { ask, given } = linked({
    drop: () => [],
    floor: () => 12,
    page: () => ({ page: 3, effects: [] }),
  });
  await ask("history:drop", { channel, keep: [] });
  await ask("history:floor", { channel, open: true });
  await ask("history:page", { channel, open: true });
  assert.deepEqual(given("drop"), [filled(1, 32), undefined, []]);
  assert.deepEqual(given("floor"), [filled(1, 32), undefined, true]);
  assert.deepEqual(given("page")?.slice(2), [undefined, true]);
});

test("with no connection a page is ended, a floor null and a drop nothing", async () => {
  const { ask, none } = linked();
  none();
  assert.deepEqual(await ask("history:page", { channel }), { is: "ended" });
  assert.equal(await ask("history:floor", { channel }), null);
  assert.equal(await ask("history:drop", { channel, upTo: 5, keep: [] }), undefined);
  assert.deepEqual(await ask("search:candidates", { scope: { is: "everywhere" }, from: [] }), {
    is: "ended",
  });
  assert.deepEqual(await ask("search:open", { run: 1, positions: [] }), { is: "ended" });
  assert.equal(await ask("search:stop", { run: 1 }), undefined);
});

const candidate = (i: number) => ({
  position: i,
  channel: filled(1, 32),
  ...(i % 5 === 0 && { thread: refBytes }),
  sender: filled(2, 32),
  time: 1_700_000_000_000 + i,
  row: "text" as const,
  name: filled(i % 250, 16),
});

test("a search's scope and filters reach the link, and its candidates come in hex", async () => {
  const { ask, given } = linked({ searchCandidates: () => [candidate(5), candidate(4)] });
  const answer = await ask("search:candidates", {
    scope: { is: "thread", channel, root: ref },
    from: [bot],
    since: 1_700_000_000_500,
  });
  assert.deepEqual(given("searchCandidates")?.slice(0, 2), [
    { channel: filled(1, 32), root: refBytes },
    { from: [filled(2, 32)], since: 1_700_000_000_500 },
  ]);
  const said = { channel, sender: bot, row: "text" };
  assert.deepEqual(answer, {
    is: "candidates",
    list: [
      { ...said, position: 5, thread: ref, time: 1_700_000_000_005, name: hexOf(5, 16) },
      { ...said, position: 4, time: 1_700_000_000_004, name: hexOf(4, 16) },
    ],
  });
});

test("a search's list tells how many channels the link could not read, and says nothing when there is none", async () => {
  const counted = linked({ searchCandidates: () => [candidate(5)], searchUnreadable: () => 2 });
  const answer = await counted.ask("search:candidates", { scope: { is: "everywhere" }, from: [] });
  assert.equal((answer as { unreadable?: number }).unreadable, 2);
  assert.equal((answer as { list: unknown[] }).list.length, 1);
  assert.deepEqual(counted.given("searchUnreadable"), [{}]);
  const none = linked({ searchCandidates: () => [candidate(5)], searchUnreadable: () => 0 });
  const plain = await none.ask("search:candidates", { scope: { is: "everywhere" }, from: [] });
  assert.equal("unreadable" in (plain as object), false);
  const scoped = linked({ searchCandidates: () => [], searchUnreadable: () => 1 });
  assert.deepEqual(
    await scoped.ask("search:candidates", { scope: { is: "channel", channel }, from: [] }),
    { is: "candidates", list: [], unreadable: 1 },
  );
  assert.deepEqual(scoped.given("searchUnreadable"), [{ channel: filled(1, 32) }]);
});

test("25,000 candidates cross the wire in one answer", async () => {
  const list = Array.from({ length: 25_000 }, (_, i) => candidate(i));
  const { ask } = linked({ searchCandidates: () => list });
  const start = performance.now();
  const answer = await ask("search:candidates", { scope: { is: "everywhere" }, from: [] });
  const crossed = structuredClone(answer) as { list: unknown[] };
  assert.equal(crossed.list.length, 25_000);
  // Far over the measured time: a fence against a conversion that went quadratic.
  assert.ok(performance.now() - start < 10_000);
});

test("a search's batch is opened and the run stopped through the link", async () => {
  const { ask, given } = linked({ searchOpen: () => ({ effects: [] }) });
  assert.deepEqual(await ask("search:open", { run: 1, positions: [4, 2] }), { is: "asked" });
  await ask("search:stop", { run: 1 });
  assert.deepEqual(given("searchOpen")?.slice(0, 2), [1, [4, 2]]);
  assert.deepEqual(given("searchStop"), [1]);
});
