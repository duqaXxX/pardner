/**
 * The router (`app/main/router.ts`, design 3.5 and 4.1 layer 5): the origin of the frame that
 * sent a message decides which kind of window speaks, the contract's shape checks the argument,
 * `senderMayCall` the kind and the binding, and only then does a handler hear of it. Every request
 * of the contract is tried with a good argument, each wrong shape made from it, and every kind of
 * window that may not send it. The handlers record what reaches them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Channel,
  EVENT_METHODS,
  EVENT_STATE,
  type Events,
  REQUESTS,
  WINDOWS,
  type WindowKind,
} from "../../app/host-interface.ts";
import {
  createRouter,
  gateOf,
  installRouters,
  type LinkInterface,
  type MainHandlers,
  Refusal,
  type Sender,
  type Target,
  unbuilt,
} from "../../app/main/router.ts";
import { head } from "../../src/protocol/items.ts";
import { KINDS } from "./fake-host.ts";
import {
  BOUND,
  FILE_OPEN,
  FORM,
  GOOD,
  ID,
  OTHER,
  OWN,
  PANEL,
  PANEL_FIELDS,
  REF,
  wrongShapes,
} from "./good-arguments.ts";

const CHANNELS = Object.keys(REQUESTS) as Channel[];
/** What no handler may ever see in an error: a marker inside an argument. */
const MARK = "mkmark-secret";

interface Heard {
  method: string;
  from: Sender;
  argument: unknown;
}

/** A router whose handlers record what reaches them and answer with their own method's name, but for those `answers` gives. */
function harness(answers: Record<string, (argument: unknown) => unknown> = {}) {
  const heard: Heard[] = [];
  const table = (to: "main" | "link") =>
    Object.fromEntries(
      Object.values(REQUESTS)
        .filter((request) => request.to === to)
        .map(({ as }) => [
          as,
          (from: Sender, argument: unknown) => {
            heard.push({ method: as, from, argument });
            return answers[as] ? answers[as](argument) : `answer:${as}`;
          },
        ]),
    );
  const router = createRouter({
    main: table("main") as unknown as MainHandlers,
    link: table("link") as unknown as LinkInterface,
  });
  const sent: { id: number; channel: string; payload: unknown }[] = [];
  const destroyed = new Map<number, () => void>();
  const loaded = new Map<number, () => void>();
  let next = 1;
  /** A window of `kind` (with the content a bound kind was opened with), and the origin its frame has. */
  const open = (kind: WindowKind, content?: Parameters<typeof router.add>[2]) => {
    const id = next++;
    const target: Target = {
      id,
      send: (channel, payload) => sent.push({ id, channel, payload }),
      once: (_event, listener) => destroyed.set(id, listener),
      on: (_event, listener) => loaded.set(id, listener),
    };
    router.add(target, kind, content);
    return { id, origin: WINDOWS[kind].origin as string | undefined };
  };
  return {
    router,
    heard,
    sent,
    open,
    close: (id: number) => destroyed.get(id)?.(),
    /** The window's page has finished loading. */
    load: (id: number) => loaded.get(id)?.(),
  };
}

const CONTENT = {
  file: {
    kind: "file",
    channel: ID,
    thread: "t",
    bot: ID,
    source: { is: "path", path: "/a" },
  },
  issue: { kind: "issue", channel: ID, bot: ID, about: { channel: OTHER } },
} as const;

/** What a kind with no binding of its own sends only with a certain one, or a certain argument (`requests/setup-window.test.ts`). */
const HELD = new Set([
  ...["form setup:step", "form window:open", "form start:send", "form channels:acknowledge"],
  // A thread's window sends these with certain arguments alone (`thread-window-contract.test.ts`).
  ...["thread composer:tick", "thread prefs:set", "thread window:open", "thread window:show-main"],
  // The phone's page sends these with certain arguments alone (`phone-main.test.ts`).
  ...["phone window:open", "phone channels:send", "phone composer:send"],
  // The Settings window and the menu panel send some acts on the arrangement alone (`host-interface.test.ts`).
  "settings sections:arrange",
  "menu-panel sections:arrange",
  // The Settings window takes off the link what it was told alone (below).
  "settings channels:acknowledge",
]);
/** The kinds that may send `channel` with no binding to hold them. */
const free = (channel: Channel) =>
  KINDS.filter(
    (kind) =>
      (WINDOWS[kind].may as readonly string[]).includes(channel) &&
      !BOUND.includes(kind as never) &&
      !HELD.has(`${kind} ${channel}`),
  );
/** One good argument per request, `undefined` for a request with none. */
const goods = (channel: Channel): unknown[] =>
  REQUESTS[channel].arg === null ? [undefined] : (GOOD[channel] ?? []);

const refused = (promise: Promise<unknown>, pattern: RegExp) => assert.rejects(promise, pattern);

test("every request of the contract reaches its handler with a good argument, once, and the answer comes back", async () => {
  let tried = 0;
  // `setup:step` is sent by a set-up's window alone, and `start:send` by the message window: both are bound ones (below).
  // The push requests are the main process's own: no window sends them (iPhone push design 6 and 11.1).
  const paged = CHANNELS.filter((name) => !name.startsWith("push:"));
  for (const channel of paged.filter((name) => name !== "setup:step" && name !== "start:send")) {
    const kinds = free(channel);
    assert.ok(kinds.length > 0, `${channel} is sent by some kind with no binding`);
    for (const kind of kinds) {
      for (const good of goods(channel)) {
        const h = harness();
        const from = h.open(kind);
        const args = good === undefined ? [] : [good];
        // A phase of `sheet` is showing, so that the recovery key is the link's to answer.
        h.router.publishPhase({ is: "sheet", context: "c" });
        const answer = await h.router.route(from, channel, args);
        const { as } = REQUESTS[channel];
        assert.equal(answer, `answer:${as}`, `${kind} ${channel}`);
        assert.equal(h.heard.length, 1, `${kind} ${channel}`);
        assert.equal(h.heard[0]?.method, as);
        assert.equal(h.heard[0]?.argument, good);
        assert.deepEqual(h.heard[0]?.from, { id: from.id, kind, binding: null });
        tried++;
      }
    }
  }
  assert.ok(tried > 150, `${tried} sends tried`);
});

test("the message window's start:send reaches the handler as the window's own sender, and no unbound form's does", async () => {
  const h = harness();
  const content = { kind: "form", form: { is: "start", channel: ID, bot: OTHER } } as const;
  const from = h.open("form", content);
  const choice = { choice: { model: "opus", effort: "high", mode: "normal" } };
  assert.equal(await h.router.route(from, "start:send", [choice]), "answer:sendStart");
  assert.deepEqual(h.heard[0]?.from, { id: from.id, kind: "form", binding: { channel: ID } });
  await refused(h.router.route(h.open("form"), "start:send", [choice]), /not allowed/);
  await refused(h.router.route(from, "start:send", [{ choice: { mode: "x" } }]), /wrong shape/);
});

test("a request goes to the link or the main process as the contract says", async () => {
  const h = harness();
  const main = h.open("main");
  await h.router.route(main, "app:info", []);
  await h.router.route(main, "channels:alone", [{ channel: ID }]);
  assert.deepEqual(
    h.heard.map((entry) => entry.method),
    ["appInfo", "aloneIn"],
  );
});

test("every wrong shape of every request is refused before a handler hears of it", async () => {
  const h = harness();
  const window = Object.fromEntries(KINDS.map((kind) => [kind, h.open(kind)])) as Record<
    WindowKind,
    ReturnType<typeof h.open>
  >;
  let tried = 0;
  for (const channel of CHANNELS) {
    // The shape is checked before the sender's rules: `setup:step` has no free sender.
    const kind = free(channel)[0] ?? "form";
    for (const good of GOOD[channel] ?? []) {
      for (const { where, bad } of wrongShapes(good, channel)) {
        await assert.rejects(
          h.router.route(window[kind], channel, [bad]),
          /\(wrong shape\)/,
          `${channel} at ${where}`,
        );
        tried++;
      }
    }
    // What a request that takes one needs, and one that takes none refuses.
    const request = REQUESTS[channel];
    const extra = request.arg === null ? [{}] : [];
    await refused(h.router.route(window[kind], channel, extra), /\(wrong shape\)/);
    await refused(
      h.router.route(window[kind], channel, [...goods(channel).slice(0, 1), 1]),
      /\(wrong shape\)/,
    );
    tried += 2;
  }
  assert.ok(tried > 2000, `${tried} wrong shapes tried`);
  assert.deepEqual(h.heard, []);
});

test("a kind that may not send a request is refused, with a good argument and with none", async () => {
  const h = harness();
  let tried = 0;
  for (const kind of KINDS) {
    const from = h.open(kind);
    for (const channel of CHANNELS) {
      if ((WINDOWS[kind].may as readonly string[]).includes(channel)) continue;
      for (const good of goods(channel)) {
        await refused(
          h.router.route(from, channel, good === undefined ? [] : [good]),
          new RegExp(`refused: ${channel} \\(not allowed\\)`),
        );
        tried++;
      }
    }
  }
  assert.ok(tried > 400, `${tried} refusals tried`);
  assert.deepEqual(h.heard, []);
});

test("a sender is a registered window whose frame has that kind's origin, and no other", async () => {
  const h = harness();
  const main = h.open("main");
  const settings = h.open("settings");
  const good = [] as unknown[];
  await h.router.route(main, "app:info", good); // the control
  for (const [what, from] of Object.entries({
    "a frame that is gone": { id: main.id, origin: undefined },
    "an opaque origin": { id: main.id, origin: "null" },
    "no origin": { id: main.id, origin: "" },
    "a prefix": { id: main.id, origin: "app://main.evil" },
    "a port": { id: main.id, origin: "app://main:8080" },
    "another case": { id: main.id, origin: "APP://main" },
    "a path": { id: main.id, origin: "app://main/" },
    "another scheme": { id: main.id, origin: "https://main" },
    "a file": { id: main.id, origin: "file://" },
    "a kind's name for another's window": { id: main.id, origin: WINDOWS.settings.origin },
    "another kind's window with this origin": { id: settings.id, origin: WINDOWS.main.origin },
    "a window nobody registered": { id: 999, origin: WINDOWS.main.origin },
  })) {
    await refused(h.router.route(from, "app:info", good), /refused: app:info \(wrong sender\)/);
    assert.equal(h.heard.length, 1, what);
  }
});

test("a channel that is no request is refused, whatever the name does to an object", async () => {
  const h = harness();
  const main = h.open("main");
  for (const channel of [
    "constructor",
    "__proto__",
    "toString",
    "hasOwnProperty",
    "valueOf",
    "app:info ",
    "app:info\0",
    "APP:INFO",
    "",
    "x".repeat(10_000),
  ]) {
    await assert.rejects(h.router.route(main, channel, []), (error: Error) => {
      assert.ok(error instanceof Refusal);
      assert.equal(error.message, "refused: unknown channel");
      return true;
    });
  }
  assert.deepEqual(h.heard, []);
});

test("an error names the cause and carries nothing of the argument", async () => {
  const h = harness();
  const main = h.open("main");
  const reply = h.open("reply");
  const sent = { text: MARK, pasted: true };
  const text = { ...sent, extra: MARK };
  const failure = (promise: Promise<unknown>) =>
    promise.then(
      () => assert.fail("not refused"),
      (error: Error) => error,
    );
  const errors = await Promise.all([
    failure(h.router.route(main, "pairing:enter", [text])), // shape
    failure(h.router.route(reply, "pairing:enter", [sent])), // kind
    failure(h.router.route({ ...main, origin: "null" }, "pairing:enter", [sent])), // sender
  ]);
  for (const error of errors) {
    assert.ok(error instanceof Refusal);
    assert.equal(error.message.includes(MARK), false);
    assert.equal(JSON.stringify(error).includes(MARK), false);
    assert.ok(error.message.length < 80, error.message);
  }
  assert.deepEqual(
    errors.map((error) => error.message),
    [
      "refused: pairing:enter (wrong shape)",
      "refused: pairing:enter (not allowed)",
      "refused: pairing:enter (wrong sender)",
    ],
  );
});

test("a handler that is not built refuses with a typed error, and one that throws is not swallowed", async () => {
  const router = createRouter({ main: unbuilt("main"), link: unbuilt("link") });
  const target: Target = { id: 1, send: () => {}, once: () => {}, on: () => {} };
  router.add(target, "main");
  const from = { id: 1, origin: WINDOWS.main.origin as string | undefined };
  await refused(
    router.route(from, "window:open", [GOOD["window:open"]?.[0]]),
    /refused: window:open \(not built\)/,
  );
  await refused(
    router.route(from, "channels:alone", [{ channel: ID }]),
    /refused: channels:alone \(not built\)/,
  );
  const failing = createRouter({
    main: { ...unbuilt("main"), showEmoji: () => Promise.reject(new Error("boom")) },
    link: unbuilt("link"),
  });
  failing.add(target, "main");
  await refused(failing.route(from, "emoji:show", []), /boom/);
});

test("a table that lacks a method refuses as not built, and no handler changes a window's binding or content", async () => {
  const target: Target = { id: 1, send: () => {}, once: () => {}, on: () => {} };
  const from = { id: 1, origin: WINDOWS.main.origin as string | undefined };
  const bare = createRouter({ main: {} as MainHandlers, link: {} as LinkInterface });
  bare.add(target, "main");
  await refused(bare.route(from, "window:content", []), /refused: window:content \(not built\)/);
  await refused(bare.route(from, "channels:alone", [{ channel: ID }]), /\(not built\)/);

  const content = { ...CONTENT.issue, about: { channel: ID, thread: "t" } };
  const attempts: string[] = [];
  const seen: unknown[] = [];
  const router = createRouter({
    main: {
      ...unbuilt("main"),
      closeWindow: (sender: Sender) => {
        const { binding } = sender;
        for (const [name, change] of Object.entries<() => unknown>({
          binding: () => ((binding as { channel: string }).channel = "x"),
          about: () => ((binding?.about as { thread: string }).thread = "x"),
        }))
          try {
            change();
          } catch {
            attempts.push(name);
          }
        seen.push({ binding });
      },
    },
    link: unbuilt("link"),
  });
  router.add(target, "issue", content);
  const issue = { id: 1, origin: WINDOWS.issue.origin as string | undefined };
  await router.route(issue, "window:close", []);
  assert.deepEqual(attempts, ["binding", "about"], "each change threw");
  await router.route(issue, "window:close", []);
  assert.equal(attempts.length, 4);
  assert.equal(Object.isFrozen(content), false, "the caller's own content is left alone");
  const own = {
    binding: { channel: ID, bot: ID, about: { channel: ID, thread: "t" } },
  };
  assert.deepEqual(seen, [own, own], "what the handler saw is what the window was opened with");
});

test("the router answers each of the contract's channels on the ipc, with the sender's frame", async () => {
  const h = harness();
  const registered = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
  installRouters(
    { handle: (channel, listener) => void registered.set(channel, listener as never) },
    () => [h.router],
  );
  assert.deepEqual([...registered.keys()].sort(), [...CHANNELS].sort());
  const main = h.open("main");
  const event = (origin: string | undefined) => ({
    sender: { id: main.id },
    senderFrame: origin === undefined ? null : { origin },
  });
  assert.equal(await registered.get("app:info")?.(event("app://main")), "answer:appInfo");
  await refused(
    registered.get("app:info")?.(event("app://settings")) as Promise<unknown>,
    /wrong sender/,
  );
  await refused(registered.get("app:info")?.(event(undefined)) as Promise<unknown>, /wrong sender/);
  await refused(
    registered.get("app:info")?.(event("app://main"), 1) as Promise<unknown>,
    /wrong shape/,
  );
});

test("one registration answers for every router, the one that holds the sending page, and refuses a page none holds", async () => {
  const [first, second] = [harness(), harness()];
  const registered = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
  installRouters(
    { handle: (channel, listener) => void registered.set(channel, listener as never) },
    () => [first.router, second.router],
  );
  const event = (id: number) => ({ sender: { id }, senderFrame: { origin: "app://main" } });
  // Ids are unique in the app: the second's page has one the first never gave out.
  first.open("main");
  second.open("menu-panel");
  const theirs = second.open("main");
  assert.equal(await registered.get("app:info")?.(event(theirs.id)), "answer:appInfo");
  assert.deepEqual(first.heard, [], "never the other person's table");
  assert.equal(second.heard.length, 1);
  await refused(registered.get("app:info")?.(event(99)) as Promise<unknown>, /wrong sender/);
  assert.equal(first.heard.length + second.heard.length, 1);
});

// What a bound window may send, through the router

test("a window opened with an issue binding sends its one request and asks about its own channel", async () => {
  for (const kind of BOUND) {
    const h = harness();
    const from = h.open(kind, CONTENT[kind]);
    const prompt = (over: Record<string, unknown>) => ({ message: { ...FORM[kind], ...over } });
    await h.router.route(from, "channels:send", [prompt({})]);
    assert.equal(h.heard.at(-1)?.method, "send");
    assert.deepEqual(h.heard.at(-1)?.from.binding, { ...OWN, about: { channel: OTHER } });
    await h.router.route(from, "window:close", []);
    const before = h.heard.length;
    const attacks = [
      prompt({ do: "set", bypass: true }),
      prompt({ do: "open", path: "a" }),
      prompt({ text: "!ls" }),
      { message: { is: "prompt", channel: ID, bot: ID, text: "!ls", files: [] } },
      prompt({ channel: OTHER }),
      prompt({ bot: OTHER }),
      prompt({ panel: PANEL[kind], about: { channel: ID } }),
      prompt({ sha: PANEL_FIELDS.sha }),
      { message: { is: "text", channel: ID, text: "t", files: [] } },
      { message: { is: "reply", channel: ID, request: REF, answer: { type: "shell", run: true } } },
    ];
    for (const attack of attacks)
      await refused(h.router.route(from, "channels:send", [attack]), /not allowed/);
    // It deletes the requests it made, in its own channel alone.
    await h.router.route(from, "channels:delete-messages", [{ channel: ID, targets: [REF] }]);
    assert.equal(h.heard.pop()?.method, "deleteMessages", "its own channel is answered");
    await refused(
      h.router.route(from, "channels:delete-messages", [{ channel: OTHER, targets: [REF] }]),
      /not allowed/,
    );
    assert.equal(h.heard.length, before, kind);
  }
});

test("a file window is refused every send, delete and fetch, and hears no reading", async () => {
  const h = harness();
  const [held] = FILE_OPEN;
  const file = h.open("file", held?.content as Parameters<typeof h.open>[1]);
  for (const [channel, argument] of [
    ["channels:send", { message: { ...FORM.issue, do: "open", path: "/a", panel: undefined } }],
    ["channels:delete-messages", { channel: ID, targets: [REF] }],
    ["files:fetch", { channel: ID, blob: ID }],
    ["link:sync", undefined],
    ["window:open", held],
  ] as const)
    await refused(
      h.router.route(file, channel, argument === undefined ? [] : [argument]),
      /not allowed/,
    );
  assert.equal(h.heard.length, 0);
  await h.router.route(file, "window:held", []);
  assert.equal(h.heard.at(-1)?.method, "windowHeld");
  assert.equal(h.heard.at(-1)?.from.binding, null);
  h.router.deliver("link:reading", { is: "loaded" });
  h.router.deliver("link:channels", { outboxes: {}, unreadable: [], undelivered: {} });
  h.router.deliverTo(file.id, "link:reading", { is: "reset" });
  assert.deepEqual(h.sent, []);
});

// What an issue window hears: the messages of its bound channel alone

const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));
const message = (channel: string, text: string) => ({
  do: "message",
  position: 1,
  channel: bytes(channel),
  text,
});
const deletion = (channel: string) => ({
  do: "deletion",
  channel: bytes(channel),
  scope: "messages",
  covered: [],
});
const item = (content: string) => ({ name: "n", content, state: "waiting", files: [] });

/** Everything the link says of its channels and its reading, with the messages of two channels in it. */
const SAID: [event: "link:channels" | "link:reading", payload: unknown][] = [
  [
    "link:channels",
    {
      creating: OTHER,
      refusal: { channel: OTHER, code: 4 },
      unreadable: [OTHER, ID],
      outboxes: { [ID]: [item("mine")], [OTHER]: [item("theirs")] },
      undelivered: { [OTHER]: [item("theirs too")], [ID]: [item("mine too")] },
    },
  ],
  [
    "link:reading",
    {
      is: "delivered",
      views: [
        message(OTHER, "theirs"),
        message(ID, "mine"),
        deletion(OTHER),
        deletion(ID),
        { do: "rest", first: true },
        { do: "incarnation", incarnation: bytes(ID), first: true, changed: false },
        { do: "update-needed" },
        { do: "a-new-view", text: "unknown" },
      ],
    },
  ],
  ["link:reading", { is: "delivered", views: [message(OTHER, "theirs alone")] }],
  ["link:reading", { is: "page", value: { do: "page", page: 1, channel: bytes(ID), done: true } }],
  [
    "link:reading",
    { is: "page", value: { do: "page", page: 2, channel: bytes(OTHER), done: true } },
  ],
  ["link:reading", { is: "dropped", value: { do: "dropped", channel: bytes(ID), gone: [] } }],
  ["link:reading", { is: "dropped", value: { do: "dropped", channel: bytes(OTHER), gone: [] } }],
  ["link:reading", { is: "found", value: { do: "found", run: 1, position: 1, text: "theirs" } }],
  ["link:reading", { is: "usage", value: { do: "usage" } }],
  ["link:reading", { is: "arrangement", value: { do: "arrangement" } }],
  ["link:reading", { is: "profile-write", value: { do: "profile-write" } }],
  ["link:reading", { is: "profile", value: { do: "profile" } }],
  ["link:reading", { is: "names", value: { do: "names", names: [] } }],
  ["link:reading", { is: "loaded" }],
  ["link:reading", { is: "unreached" }],
  ["link:reading", { is: "reset" }],
];

/** What of `SAID` a window bound to the channel `ID` is told. */
const OWN_ONLY: unknown[] = [
  {
    unreadable: [ID],
    outboxes: { [ID]: [item("mine")] },
    undelivered: { [ID]: [item("mine too")] },
  },
  {
    is: "delivered",
    views: [
      message(ID, "mine"),
      deletion(ID),
      { do: "rest", first: true },
      { do: "incarnation", incarnation: bytes(ID), first: true, changed: false },
      { do: "update-needed" },
    ],
  },
  { is: "page", value: { do: "page", page: 1, channel: bytes(ID), done: true } },
  { is: "dropped", value: { do: "dropped", channel: bytes(ID), gone: [] } },
  { is: "profile", value: { do: "profile" } },
  { is: "names", value: { do: "names", names: [] } },
  { is: "loaded" },
  { is: "unreached" },
  { is: "reset" },
];

test("an issue window hears of its bound channel's messages and outbox alone, live and at link:sync; the main window hears all", () => {
  for (const toOne of [false, true]) {
    const h = harness();
    const issue = h.open("issue", CONTENT.issue);
    const main = h.open("main");
    for (const [event, payload] of SAID)
      if (toOne) {
        h.router.deliverTo(issue.id, event, payload as never);
        h.router.deliverTo(main.id, event, payload as never);
      } else h.router.deliver(event, payload as never);
    const told = (id: number) =>
      h.sent.filter((entry) => entry.id === id).map((entry) => entry.payload);
    assert.deepEqual(told(issue.id), OWN_ONLY, `to one: ${toOne}`);
    assert.deepEqual(
      told(main.id),
      SAID.map(([, payload]) => payload),
      "the main window's events are as the link said them",
    );
    assert.equal(JSON.stringify(told(issue.id)).includes("theirs"), false);
  }
});

test("an issue window is told the channel-naming fields of the link's state for its own channel alone, and no field it was not listed for", () => {
  const h = harness();
  const issue = h.open("issue", CONTENT.issue);
  const own = { creating: ID, refusal: { channel: ID, code: 4 } };
  const state = (over: object) => ({
    outboxes: {},
    undelivered: {},
    unreadable: [ID, OTHER],
    ...over,
  });
  h.router.deliverTo(issue.id, "link:channels", state(own) as never);
  h.router.deliverTo(issue.id, "link:channels", state({ ...own, added: [OTHER] }) as never);
  h.router.deliverTo(
    issue.id,
    "link:channels",
    state({ creating: OTHER, refusal: { channel: OTHER, code: 4 } }) as never,
  );
  const [first, second, third] = h.sent.map((entry) => entry.payload);
  const mine = { outboxes: {}, undelivered: {}, unreadable: [ID] };
  assert.deepEqual(first, { ...mine, ...own });
  assert.deepEqual(second, { ...mine, ...own }, "a field the list does not name is not passed");
  assert.deepEqual(third, mine, "another channel's creation and refusal are not passed");
});

test("an issue window with no binding is told no channel's message", () => {
  const h = harness();
  const issue = h.open("issue");
  for (const [event, payload] of SAID) h.router.deliver(event, payload as never);
  assert.ok(h.sent.every((entry) => entry.id === issue.id));
  const all = JSON.stringify(h.sent);
  assert.equal(all.includes("theirs"), false);
  assert.equal(all.includes("mine"), false);
});

test("a channel named as a property of an object is no channel of an issue window's outbox", () => {
  const h = harness();
  const issue = h.open("issue", CONTENT.issue);
  h.router.deliverTo(issue.id, "link:channels", {
    outboxes: {},
    unreadable: [],
    undelivered: {},
  });
  assert.deepEqual(h.sent[0]?.payload, {
    outboxes: {},
    unreadable: [],
    undelivered: {},
  });
});

test("a bound window with no binding is refused everything, also what its kind may send", async () => {
  for (const kind of BOUND) {
    const h = harness();
    const from = h.open(kind); // opened with no content: no binding
    for (const channel of WINDOWS[kind].may) {
      for (const good of goods(channel)) {
        await refused(
          h.router.route(from, channel, good === undefined ? [] : [good]),
          /not allowed/,
        );
      }
    }
    await refused(h.router.route(from, "window:close", []), /not allowed/);
    assert.deepEqual(h.heard, []);
  }
});

test("the binding is the window's own: another window of the kind, opened with other content, keeps its own", async () => {
  const h = harness();
  const mine = h.open("issue", CONTENT.issue);
  const theirs = h.open("issue", { ...CONTENT.issue, channel: OTHER, bot: OTHER });
  const prompt = { message: { ...FORM.issue } };
  await h.router.route(mine, "channels:send", [prompt]);
  await refused(h.router.route(theirs, "channels:send", [prompt]), /not allowed/);
  await h.router.route(theirs, "channels:send", [
    { message: { ...FORM.issue, channel: OTHER, bot: OTHER } },
  ]);
  assert.deepEqual(
    h.heard.map((entry) => entry.from.binding),
    [
      { ...OWN, about: { channel: OTHER } },
      { channel: OTHER, bot: OTHER, about: { channel: OTHER } },
    ],
  );
});

test("a window's content has the kind it was opened as, and a bound kind needs its own", () => {
  const h = harness();
  assert.throws(() => h.open("file", CONTENT.issue), /content/);
  assert.throws(() => h.open("main", CONTENT.file), /content/);
});

test("a window that was closed is no sender any more", async () => {
  const h = harness();
  const main = h.open("main");
  await h.router.route(main, "app:info", []);
  h.close(main.id);
  await refused(h.router.route(main, "app:info", []), /wrong sender/);
  h.router.publishPhase({ is: "paired" });
  assert.deepEqual(h.sent, [], "a closed window hears nothing");
});

test("the router says whether a window of a kind is open, and tells the kind of each that ends", () => {
  const h = harness();
  const ended: string[] = [];
  h.router.onEnd((kind) => void ended.push(kind));
  assert.equal(h.router.has("main"), false);
  const main = h.open("main");
  const settings = h.open("settings");
  assert.equal(h.router.has("main"), true);
  h.close(settings.id);
  assert.deepEqual(ended, ["settings"]);
  assert.equal(h.router.has("settings"), false, "no longer registered when the listener hears");
  h.close(main.id);
  assert.deepEqual(ended, ["settings", "main"]);
  assert.equal(h.router.has("main"), false);
});

// The recovery key

test("the recovery key is answered by the link only while a sheet is showing, null otherwise", async () => {
  const h = harness();
  const main = h.open("main");
  const ask = () => h.router.route(main, "pairing:recovery-key", []);
  assert.equal(await ask(), null, "no phase known yet");
  h.router.publishPhase({ is: "unpaired" });
  assert.equal(await ask(), null);
  h.router.publishPhase({ is: "sheet", context: "c" });
  assert.equal(await ask(), "answer:recoveryKey");
  h.router.publishPhase({ is: "paired" });
  assert.equal(await ask(), null, "the sheet is gone");
  assert.equal(h.heard.filter((entry) => entry.method === "recoveryKey").length, 1);
});

test("the phase and the gate are published by publishPhase alone, so the recovery key's gate cannot go stale", async () => {
  const h = harness();
  const main = h.open("main");
  h.router.publishPhase({ is: "sheet", context: "c" });
  // @ts-expect-error `deliver` takes neither the phase nor the gate: `publishPhase` keeps them together
  h.router.deliver("link:phase", { is: "paired" });
  // @ts-expect-error nor the gate
  h.router.deliver("link:gate", "paired");
  assert.equal(await h.router.route(main, "pairing:recovery-key", []), null);
});

// The menu panel's page, the menu bar item and the notifications (P10 design 4.2)

for (const channel of ["panel:state", "notify:show", "notify:remove", "notify:delivered"] as const)
  test(`${channel} reaches its handler from the menu panel, and is refused from every other window`, async () => {
    const h = harness();
    const panel = h.open("menu-panel");
    for (const good of goods(channel))
      await h.router.route(panel, channel, good === undefined ? [] : [good]);
    assert.equal(h.heard.length, goods(channel).length);
    assert.ok(h.heard.every((entry) => entry.from.kind === "menu-panel"));
    h.heard.length = 0;
    // The iPhone's page reads and removes what iOS shows of its person too (iPhone push design 10).
    const phones = channel === "notify:remove" || channel === "notify:delivered";
    const others = [
      ...KINDS.filter((kind) => kind !== "menu-panel" && !(phones && kind === "phone")).map(
        (kind) => ({ kind, ...h.open(kind) }),
      ),
      // The two bound windows have rules of their own.
      { kind: "a bound issue", ...h.open("issue", CONTENT.issue) },
      {
        kind: "a set-up",
        ...h.open("form", {
          kind: "form",
          form: { is: "setup", channel: ID, bot: ID, mode: "first" },
        }),
      },
    ];
    for (const { kind, ...from } of others)
      for (const good of goods(channel))
        await assert.rejects(
          h.router.route(from, channel, good === undefined ? [] : [good]),
          new RegExp(`refused: ${channel} \\(not allowed\\)`),
          kind,
        );
    assert.deepEqual(h.heard, []);
  });

for (const [event, payload, kinds] of [
  ["window:edit", "undo", ["main", "composer", "thread"]],
  ["window:edit", "redo", ["main", "composer", "thread"]],
  ["window:seen", true, ["thread"]],
  ["window:find", undefined, ["main"]],
] as const)
  test(`${event} (${JSON.stringify(payload ?? null).slice(0, 20)}) is heard by ${kinds.join(" and ")} alone, and never replayed`, () => {
    const h = harness();
    const windows = KINDS.map((kind) => ({ kind, ...h.open(kind) }));
    h.router.deliver(event, payload as never);
    for (const { id } of windows) h.router.deliverTo(id, event, payload as never);
    const expected = windows
      .filter(({ kind }) => (kinds as readonly string[]).includes(kind))
      .map(({ id }) => ({ id, channel: event, payload }));
    assert.deepEqual(h.sent, [...expected, ...expected]);
    h.sent.length = 0;
    for (const { id } of windows) h.load(id);
    assert.deepEqual(h.sent, []);
  });

test("the detached set is the main window's, told again to one that loads later", () => {
  const h = harness();
  const windows = KINDS.map((kind) => ({ kind, ...h.open(kind) }));
  const set = [{ channel: ID, thread: "t" }];
  h.router.deliver("threads:detached", set);
  const main = windows.find(({ kind }) => kind === "main")?.id;
  assert.deepEqual(h.sent, [{ id: main, channel: "threads:detached", payload: set }]);
  h.sent.length = 0;
  for (const { id } of windows) h.load(id);
  assert.deepEqual(
    h.sent.filter((sent) => sent.channel === "threads:detached"),
    [{ id: main, channel: "threads:detached", payload: set }],
  );
});

test("window:show-main takes a thread's window for its own thread's conversation alone", async () => {
  const h = harness();
  const own = h.open("thread", { kind: "thread", channel: ID, thread: "t" });
  const asked = { channel: ID, thread: "t", inChannel: true };
  await h.router.route(own, "window:show-main", [asked]);
  assert.deepEqual(
    h.heard.map(({ method, argument }) => [method, argument]),
    [["showMain", asked]],
  );
  for (const other of [
    { ...asked, channel: OTHER },
    { ...asked, thread: "u" },
    { ...asked, inChannel: false },
    { channel: ID, thread: "t" },
    {},
  ])
    await refused(
      h.router.route(own, "window:show-main", [other]),
      /refused: window:show-main \(not allowed\)/,
    );
  assert.equal(h.heard.length, 1);
});

test("window:show-main takes inChannel from the menu panel, as from a thread's window on its own thread, and no main or settings window; the main window's content takes it from the panel and the main window", async () => {
  const h = harness();
  const panel = h.open("menu-panel");
  const main = h.open("main");
  for (const inChannel of [true, false]) {
    const asked = { channel: ID, thread: "t", inChannel };
    await h.router.route(panel, "window:show-main", [asked]);
    for (const from of [panel, main])
      await h.router.route(from, "window:open", [{ content: { kind: "main", ...asked } }]);
  }
  for (const bad of ["true", 1, null])
    await refused(
      h.router.route(panel, "window:show-main", [{ channel: ID, inChannel: bad }]),
      /\(wrong shape\)/,
    );
  assert.equal(h.heard.length, 6);
  for (const from of [main, h.open("settings")])
    await refused(
      h.router.route(from, "window:show-main", [{ channel: ID, inChannel: true }]),
      /refused: window:show-main \(not allowed\)/,
    );
});

// Events

test("an event reaches the windows of the kinds that hear it, and no other", () => {
  const h = harness();
  const windows = Object.fromEntries(KINDS.map((kind) => [kind, h.open(kind)])) as Record<
    WindowKind,
    ReturnType<typeof h.open>
  >;
  const twin = h.open("main");
  for (const event of Object.keys(EVENT_METHODS) as (keyof Events)[]) {
    h.sent.length = 0;
    // What the link says of channels and its reading, which an issue and a Settings window are told a part of, holds here nothing to cut.
    const payload = {
      marker: event,
      ...(event === "link:channels" && {
        outboxes: {},
        undelivered: {},
        unreadable: [],
      }),
      ...(event === "link:reading" && { is: "reset" }),
    };
    // The phase and the gate are `publishPhase`'s by type; their routing by kind is the same code.
    h.router.deliver(event as never, payload as never);
    const heard = KINDS.filter((kind) =>
      (WINDOWS[kind].hears as readonly string[]).includes(event),
    );
    const expected = [
      ...heard.map((kind) => windows[kind].id),
      ...(heard.includes("main") ? [twin.id] : []),
    ];
    assert.deepEqual(h.sent.map((entry) => entry.id).sort(), expected.sort(), event);
    for (const entry of h.sent) {
      assert.equal(entry.channel, event);
      // An issue and a Settings window are told the fields of the channels state by name, so a field not named is not passed to them.
      const { marker: _, ...listed } = payload;
      const cut =
        event === "link:channels" &&
        (entry.id === windows.issue.id || entry.id === windows.settings.id);
      assert.deepEqual(entry.payload, cut ? listed : payload);
    }
  }
});

// State a window opened late has not heard

const STATES = (Object.keys(EVENT_STATE) as (keyof Events)[]).filter((event) => EVENT_STATE[event]);
const hears = (kind: WindowKind, event: string) =>
  (WINDOWS[kind].hears as readonly string[]).includes(event);

test("a window opened after the events is told the last payload of each state it hears, once its page has loaded", () => {
  const h = harness();
  for (const event of Object.keys(EVENT_STATE) as (keyof Events)[]) {
    if (event === "link:phase" || event === "link:gate") continue;
    h.router.deliver(event, { marker: "old" } as never);
    h.router.deliver(event, { marker: event } as never);
  }
  h.router.publishPhase({ is: "unpaired" });
  h.router.publishPhase({ is: "paired" });
  const windows = KINDS.map((kind) => ({ kind, ...h.open(kind) }));
  assert.equal(h.sent.length, 0, "nothing is sent while the page loads");
  for (const { kind, id } of windows) {
    h.sent.length = 0;
    h.load(id);
    assert.deepEqual(
      h.sent.map((entry) => entry.channel).sort(),
      STATES.filter((event) => hears(kind, event)).sort(),
      kind,
    );
    for (const entry of h.sent) {
      assert.equal(entry.id, id);
      const expected =
        entry.channel === "link:phase"
          ? { is: "paired" }
          : entry.channel === "link:gate"
            ? "paired"
            : { marker: entry.channel };
      assert.deepEqual(entry.payload, expected, `${kind} ${entry.channel}`);
    }
  }
  // The pairing screens are the main window's alone, and whether the app is ready the panel's.
  const heard = (kind: WindowKind, event: string) => {
    h.sent.length = 0;
    h.load(windows.find((window) => window.kind === kind)?.id ?? 0);
    return h.sent.some((entry) => entry.channel === event);
  };
  assert.deepEqual(
    [
      heard("main", "link:phase"),
      heard("settings", "link:phase"),
      heard("menu-panel", "link:phase"),
    ],
    [true, false, false],
  );
  assert.deepEqual(
    [heard("menu-panel", "link:gate"), heard("main", "link:gate"), heard("reply", "link:gate")],
    [true, false, false],
  );
});

test("the reading, the channels and the announcement are never replayed, and a page that loads again is told again", () => {
  const h = harness();
  h.router.deliver("link:reading", { is: "loaded" });
  h.router.deliver("window:content-changed", undefined);
  // The channels' state carries the outbox's waiting message text, which the main process keeps none of.
  h.router.deliver("link:channels", { marker: "message text" } as never);
  h.router.deliver("link:light", "connected");
  const main = h.open("main");
  h.load(main.id);
  assert.deepEqual(
    h.sent.map((entry) => entry.channel),
    ["link:light"],
  );
  h.router.deliver("link:light", "ended");
  h.sent.length = 0;
  h.load(main.id);
  assert.deepEqual(h.sent, [{ id: main.id, channel: "link:light", payload: "ended" }]);
});

test("an event addressed to one window reaches that window alone, if its kind hears it, and is never replayed", () => {
  const h = harness();
  const settings = h.open("settings");
  const main = h.open("main");
  const reply = h.open("reply");
  h.router.deliverTo(settings.id, "window:content-changed", undefined);
  assert.deepEqual(h.sent, [
    { id: settings.id, channel: "window:content-changed", payload: undefined },
  ]);
  h.sent.length = 0;
  h.router.deliverTo(reply.id, "window:content-changed", undefined); // a kind that does not hear it
  h.router.deliverTo(999, "window:content-changed", undefined); // a window that is gone
  h.close(settings.id);
  h.router.deliverTo(settings.id, "window:content-changed", undefined);
  assert.deepEqual(h.sent, []);
  h.load(main.id);
  assert.deepEqual(h.sent, [], "nothing of it is told to a window that loads later");
});

test("a tab request reaches its handler with the id of the page that sent it: the strip's own for its calls, a thread's view for its join", async () => {
  const h = harness();
  const strip = h.open("thread-frame");
  const view = h.open("thread", { kind: "thread", channel: ID, thread: "t" });
  await h.router.route(strip, "tabs:tear", [{ id: 11, x: 5, y: -5 }]);
  await h.router.route(strip, "tabs:select", [{ id: 11 }]);
  await h.router.route(view, "tabs:join", [{ id: 12 }]);
  assert.deepEqual(
    h.heard.map(({ method, from, argument }) => [method, from.id, from.kind, argument]),
    [
      ["tearTab", strip.id, "thread-frame", { id: 11, x: 5, y: -5 }],
      ["selectTab", strip.id, "thread-frame", { id: 11 }],
      ["joinTab", view.id, "thread", { id: 12 }],
    ],
  );
  h.heard.length = 0;
  // No thread page starts a drag of a tab, selects, closes or reorders one; and the main window has no tab.
  const main = h.open("main");
  for (const [from, name, argument] of [
    [view, "tabs:tear", { id: 11, x: 5, y: -5 }],
    [view, "tabs:select", { id: 11 }],
    [view, "tabs:close", { id: 11 }],
    [view, "tabs:reorder", { id: 11, index: 0 }],
    [main, "tabs:join", { id: 11 }],
    [main, "tabs:tear", { id: 11, x: 5, y: -5 }],
  ] as const)
    await refused(h.router.route(from, name, [argument]), /not allowed/);
  assert.deepEqual(h.heard, []);
});

test("a host's tab list is told to its own strip alone, and a thread is told it is tabbed and no strip is", () => {
  const h = harness();
  const first = h.open("thread-frame");
  h.open("thread-frame");
  const view = h.open("thread", { kind: "thread", channel: ID, thread: "t" });
  const list = { tabs: [{ id: view.id, title: "go" }], shown: view.id };
  h.router.deliverTo(first.id, "tabs:changed", list);
  h.router.deliverTo(view.id, "tabs:changed", list);
  h.router.deliverTo(view.id, "window:tabbed", true);
  h.router.deliverTo(first.id, "window:tabbed", true);
  assert.deepEqual(h.sent, [
    { id: first.id, channel: "tabs:changed", payload: list },
    { id: view.id, channel: "window:tabbed", payload: true },
  ]);
});

test("a state is replaced by the next, and a window that learns nothing is told nothing", () => {
  const h = harness();
  const main = h.open("main");
  h.load(main.id);
  assert.deepEqual(h.sent, [], "no state yet");
  h.router.deliver("link:present", ["a"]);
  h.router.deliver("link:present", null);
  h.sent.length = 0;
  h.load(main.id);
  assert.deepEqual(h.sent, [{ id: main.id, channel: "link:present", payload: null }]);
});

test("the phase goes to the main window alone, and the panel is told whether the app is ready", () => {
  const h = harness();
  const main = h.open("main");
  const panel = h.open("menu-panel");
  const settings = h.open("settings");
  const phase = {
    is: "entering",
    address: "a",
    name: "n",
    asking: false,
    reading: false,
    closed: false,
    unanswered: false,
  } as const;
  h.router.publishPhase(phase);
  assert.deepEqual(h.sent, [
    { id: main.id, channel: "link:phase", payload: phase },
    { id: panel.id, channel: "link:gate", payload: "not-ready" },
  ]);
  assert.equal(
    h.sent.some((entry) => entry.id === settings.id),
    false,
  );
  h.sent.length = 0;
  h.router.publishPhase({ is: "sheet", context: "c" });
  assert.deepEqual(
    h.sent.map((entry) => [entry.id, entry.channel, entry.payload]),
    [
      [main.id, "link:phase", { is: "sheet", context: "c" }],
      [panel.id, "link:gate", "not-ready"],
    ],
  );
});

test("the gate is paired when the pairing is, starting while it starts, and not ready otherwise", () => {
  assert.equal(gateOf({ is: "paired" }), "paired");
  assert.equal(gateOf({ is: "starting" }), "starting");
  for (const phase of [
    { is: "setting-up" },
    { is: "removed" },
    { is: "keys-missing" },
    { is: "unpaired" },
    { is: "sheet", context: "c" },
    { is: "enrolling", asksSecret: false },
    { is: "put-back", advice: "a" },
    { is: "fault", kind: "failed", advice: "a" },
    { is: "recovering", step: { is: "starting" } },
  ] as const)
    assert.equal(gateOf(phase), "not-ready", phase.is);
});

test("a Settings window hears the refused names and settings alone, and takes no other off the link", async () => {
  const h = harness();
  const settings = h.open("settings");
  const of = (name: string, row: "person" | "device" | "sidebar" | "prompt") => ({
    name,
    ...head(row),
    content: "{}",
    state: "refused" as const,
    files: [],
    code: 1,
  });
  const names = [REF, ID, OTHER].map((_, i) => `${i + 1}`.repeat(32));
  const [person, message, deletion] = names as [string, string, string];
  const paneRow = of(person, "person");
  const state = {
    creating: OTHER,
    refusal: { channel: OTHER, code: 4 },
    unreadable: [OTHER],
    outboxes: { [ID]: [of(message, "prompt")] },
    undelivered: {
      [ID]: [of(message, "prompt"), { ...of(deletion, "prompt"), targets: [] }],
      [OTHER]: [paneRow],
    },
  };
  h.router.deliver("link:channels", state as never);
  assert.deepEqual(h.sent.at(-1)?.payload, {
    outboxes: {},
    unreadable: [],
    undelivered: { [OTHER]: [paneRow] },
  });

  const take = (channel: string, taken: string[]) =>
    h.router.route(settings, "channels:acknowledge", [{ channel, names: taken }]);
  assert.equal(await take(OTHER, [person]), "answer:acknowledgeUndelivered");
  for (const [channel, taken] of [
    [ID, [message]],
    [ID, [deletion]],
    [ID, [person]],
    [OTHER, [person, message]],
  ] as const)
    await refused(take(channel, [...taken]), /not allowed/);
});

test("a set-up's window takes off the link the set it sent, and no other refusal of its channel", async () => {
  const name = "5".repeat(32);
  const h = harness({ send: () => Promise.resolve({ is: "queued", name }) });
  const content = {
    kind: "form",
    form: { is: "setup", channel: ID, bot: OTHER, mode: "change" },
  } as const;
  const setup = h.open("form", content);
  const take = (from: typeof setup, names: string[]) =>
    h.router.route(from, "channels:acknowledge", [{ channel: ID, names }]);
  await refused(take(setup, [name]), /not allowed/);
  const set = { is: "control", channel: ID, bot: OTHER, do: "set", folder: "demo", files: [] };
  await h.router.route(setup, "channels:send", [{ message: set }]);
  assert.equal(await take(setup, [name]), "answer:acknowledgeUndelivered");
  await refused(take(setup, ["6".repeat(32)]), /not allowed/);
  // Another set-up window of the same channel sent nothing.
  await refused(take(h.open("form", content), [name]), /not allowed/);
});

test("the main window is not told a setting the Settings window wrote, while that window is open", async () => {
  const mine = "7".repeat(32);
  const h = harness({ arrange: () => Promise.resolve({ is: "queued", name: mine }) });
  const main = h.open("main");
  const settings = h.open("settings");
  await h.router.route(settings, "sections:arrange", [{ act: { is: "ask-beside", ask: false } }]);
  const of = (name: string) => ({
    name,
    ...head("sidebar"),
    content: "{}",
    state: "refused" as const,
    files: [],
    code: 1,
  });
  const other = "8".repeat(32);
  const state = {
    outboxes: {},
    unreadable: [],
    undelivered: { [ID]: [of(mine), of(other)], [OTHER]: [of(mine)] },
  };
  const heard = (id: number) =>
    h.sent.filter((one) => one.id === id && one.channel === "link:channels").at(-1)?.payload;
  h.router.deliver("link:channels", state as never);
  assert.deepEqual(heard(main.id), { ...state, undelivered: { [ID]: [of(other)] } });
  assert.deepEqual(heard(settings.id), state);
  h.close(settings.id);
  h.router.deliver("link:channels", state as never);
  assert.deepEqual(heard(main.id), state, "nobody else is left to say it");
});
