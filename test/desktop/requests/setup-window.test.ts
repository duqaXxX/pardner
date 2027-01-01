/**
 * The set-up window of a bot in a channel (P6, unit U0): the window that sends the folder and what new
 * threads start with as a `set` (messages design 9), so it is bound to the channel and bot it was opened with and may send
 * that and nothing else; the steps it sends (`setup:step`); and who may open it. Each refusal has its own case, here against
 * the contract and the router; the one form window of the main process is `form-window.window.ts`'s.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bindingOf,
  type Channel,
  type Content,
  REQUESTS,
  senderMayCall,
  WINDOWS,
  type WindowKind,
} from "../../../app/host-interface.ts";
import {
  createRouter,
  type LinkInterface,
  type MainHandlers,
  type Sender,
} from "../../../app/main/router.ts";
import { ABOUT, FILE, GOOD, ID, OTHER, REF } from "../good-arguments.ts";

type Form = Extract<Content, { kind: "form" }>["form"];
const form = (value: Form): Content => ({ kind: "form", form: value });

/** A channel and a bot that differ, so that a swapped field fails. */
const BOUND_TO = { channel: ID, bot: OTHER };
const THIRD = "ef".repeat(32);
const setUp = (channel = ID, bot = OTHER, mode: "first" | "change" = "first") =>
  form({ is: "setup", channel, bot, mode });
const SETTINGS = form({ is: "settings", channel: ID });
/** The forms a set-up's rules leave as they were, none bound to a bot. */
const OTHERS: Form[] = [
  { is: "create" },
  { is: "rename", what: "channel", target: ID, current: "general" },
  { is: "rename", what: "device" },
  { is: "edit-bot", bot: OTHER },
];
/** What the form kind could send before the set-up was bound: the other forms keep each. */
const FORM_REQUESTS = [
  ...["channels:create", "channels:set-name", "channels:send"],
  ...["bots:set-note", "bots:set-card", "dialog:open", "window:fit", "link:sync"],
  ...["window:content", "window:close", "prefs:get"],
] as Channel[];

const message = (fields: Record<string, unknown>) => ({
  message: { is: "control", ...BOUND_TO, do: "set", files: [], ...fields },
});
const goods = (channel: Channel): unknown[] =>
  REQUESTS[channel].arg === null ? [undefined] : (GOOD[channel] ?? []);

/** Whether the set-up's window may send this: the shape takes it first, so that the rule alone refuses. */
const may = (argument: unknown) => {
  assert.equal(REQUESTS["channels:send"].arg.is(argument), true, JSON.stringify(argument));
  return senderMayCall("form", BOUND_TO, "channels:send", argument);
};

test("a set-up's form is bound to its channel and bot, a channel's settings to its channel, no other form", () => {
  assert.deepEqual(bindingOf(setUp()), BOUND_TO);
  assert.deepEqual(bindingOf(setUp(ID, OTHER, "change")), BOUND_TO);
  assert.deepEqual(bindingOf(SETTINGS), { channel: ID });
  for (const other of OTHERS) assert.equal(bindingOf(form(other)), null, other.is);
});

test("a set-up's window sends a set of its settings, to its bot in its channel", () => {
  for (const fields of [
    { folder: "/srv/a b/ünï cödé/😀‍👩 " },
    { folder: `/${"a".repeat(4095)}` },
    { model: "opus" },
    { model: "claude-opus[1m]", effort: "e".repeat(32) },
    { model: "m".repeat(128) },
    { plan: true },
    { bypass: false },
    { folder: "/srv/a", model: "default", effort: "high", plan: true, bypass: true },
  ])
    assert.equal(may(message(fields)), true, JSON.stringify(fields).slice(0, 60));
});

test("a set-up's window is refused every other control and message", () => {
  const set = { model: "opus" };
  assert.equal(may(message(set)), true, "the control");
  for (const [what, over] of Object.entries({
    "another channel": { channel: THIRD },
    "another bot": { bot: THIRD },
    "the bot as the channel": { channel: OTHER },
    "the channel as the bot": { bot: ID },
    "a stop": { do: "stop" },
    "an open": { do: "open", path: "/srv/a" },
    "no command": { do: undefined },
    "a path": { path: "/srv/a" },
    "a line": { text: "!ls" },
    "a thread": { thread: REF },
    "a file": { files: [FILE] },
    "a panel": { panel: "files" },
    "a panel's field": { restart: "now" },
    "a subject": { about: ABOUT },
    "no folder set, an unbind": { folder: null },
  }))
    assert.equal(may(message({ ...set, ...over })), false, what);
  // Not a `set`: a prompt, a text for the channel's people, and a bot's request answered.
  for (const other of [{ is: "prompt", bot: OTHER }, { is: "text" }])
    assert.equal(
      may({ message: { channel: ID, text: "/bypass on", files: [], ...other } }),
      false,
      other.is,
    );
  for (const argument of GOOD["channels:send"] ?? [])
    assert.equal(may(argument), false, JSON.stringify(argument));
  for (const answer of [
    { type: "permission", allow: true },
    { type: "shell", run: true },
  ])
    assert.equal(
      may({ message: { is: "reply", channel: ID, request: REF, answer } }),
      false,
      answer.type,
    );
});

/** The names a window's own sends queued, as the router keeps them. */
const QUEUED_BY_IT: ReadonlySet<string> = new Set([REF.name]);

test("a set-up's window takes away the refusal of its own set alone, and no other form any", () => {
  const acknowledge = (
    binding: Parameters<typeof senderMayCall>[1],
    channel: string,
    queued = QUEUED_BY_IT,
  ) => {
    const argument = { channel, names: [REF.name] };
    assert.equal(REQUESTS["channels:acknowledge"].arg.is(argument), true);
    return senderMayCall("form", binding, "channels:acknowledge", argument, queued);
  };
  assert.equal(acknowledge(BOUND_TO, ID), true);
  assert.equal(acknowledge(BOUND_TO, ID, new Set()), false, "a message it did not send");
  assert.equal(acknowledge(BOUND_TO, THIRD), false);
  assert.equal(acknowledge(bindingOf(SETTINGS), ID), false);
  assert.equal(acknowledge(null, ID), false);
});

test("a set-up's window sends its step, its set and what a window needs, and no other request", () => {
  const allowed = [
    ...["setup:step", "link:sync", "window:fit", "channels:send", "channels:acknowledge"],
    ...["window:content", "window:close", "prefs:get"],
  ];
  const own: Partial<Record<Channel, unknown>> = {
    "channels:send": message({ plan: true }),
    "channels:acknowledge": { channel: ID, names: [REF.name] },
  };
  for (const channel of Object.keys(REQUESTS) as Channel[]) {
    const arguments_ = channel in own ? [own[channel]] : goods(channel);
    for (const argument of arguments_)
      assert.equal(
        senderMayCall("form", BOUND_TO, channel, argument, QUEUED_BY_IT),
        allowed.includes(channel),
        `${channel} ${JSON.stringify(argument)?.slice(0, 80)}`,
      );
  }
});

test("the other forms stay as they were: no message is refused them, and none of them tells a step or opens a window", () => {
  for (const content of [undefined, ...OTHERS.map(form), SETTINGS]) {
    const binding = content === undefined ? null : bindingOf(content);
    const what = content?.kind === "form" ? content.form.is : "no content";
    for (const channel of FORM_REQUESTS)
      for (const argument of goods(channel))
        assert.equal(senderMayCall("form", binding, channel, argument), true, `${what} ${channel}`);
    assert.equal(
      senderMayCall("form", binding, "channels:send", message({ channel: THIRD })),
      true,
      what,
    );
    for (const argument of goods("setup:step"))
      assert.equal(senderMayCall("form", binding, "setup:step", argument), false, what);
    if (content !== SETTINGS)
      for (const argument of goods("window:open"))
        assert.equal(senderMayCall("form", binding, "window:open", argument), false, what);
  }
  // The form kind gained those two requests with the set-up, then a bot's picture to convert (P9), the message window's Send and the
  // set-up's acknowledgement of a refused set, and no other.
  assert.deepEqual(
    [...WINDOWS.form.may].sort(),
    [
      ...FORM_REQUESTS,
      ...["setup:step", "window:open", "picture:convert", "start:send", "channels:acknowledge"],
    ].sort(),
  );
});

test("a channel's settings form opens a set-up of its channel, and nothing else", () => {
  const own = bindingOf(SETTINGS);
  const open = (content: Content) => {
    assert.equal(REQUESTS["window:open"].arg.is({ content }), true);
    return senderMayCall("form", own, "window:open", { content });
  };
  assert.equal(open(setUp(ID, OTHER, "change")), true);
  assert.equal(open(setUp(ID, THIRD, "first")), true);
  assert.equal(open(setUp(OTHER, OTHER, "change")), false, "another channel's");
  for (const argument of GOOD["window:open"] ?? []) {
    const { content } = argument as { content: Content };
    if (content.kind === "form" && content.form.is === "setup") continue;
    assert.equal(open(content), false, JSON.stringify(content));
  }
  assert.equal(open(form({ is: "settings", channel: ID })), false, "not itself again");
});

test("the composer's window opens no window itself: its ask of a set-up is `composer:setup`, which the main process records", () => {
  assert.equal(WINDOWS.composer.may.includes("window:open" as never), false);
  assert.equal(WINDOWS.composer.may.includes("composer:setup" as never), true);
  const open = (content: Content) => senderMayCall("composer", null, "window:open", { content });
  assert.equal(open(setUp()), false);
  assert.equal(open(setUp(THIRD, ID, "change")), false);
  for (const argument of GOOD["window:open"] ?? [])
    assert.equal(open((argument as { content: Content }).content), false);
  // What else the composer sends is as it was.
  assert.equal(senderMayCall("composer", null, "channels:send", message({ model: "opus" })), true);
});

test("setup:step takes one of three words and nothing the main process knows by itself", () => {
  const shape = REQUESTS["setup:step"].arg;
  for (const step of ["started", "done", "failed"]) assert.equal(shape.is({ step }), true, step);
  for (const bad of [
    {},
    { step: "closed" },
    { step: "Started" },
    { step: "" },
    { step: "done", channel: ID },
    { step: "done", bot: ID },
    "done",
  ])
    assert.equal(shape.is(bad), false, JSON.stringify(bad));
  assert.equal(REQUESTS["setup:step"].to, "main");
  assert.equal(REQUESTS["setup:step"].as, "setupStep");
  const senders = (Object.keys(WINDOWS) as WindowKind[]).filter((kind) =>
    (WINDOWS[kind].may as readonly string[]).includes("setup:step"),
  );
  assert.deepEqual(senders, ["form", "phone"]);
});

// Through the router

function harness() {
  const heard: { method: string; from: Sender }[] = [];
  const table = (to: "main" | "link") =>
    Object.fromEntries(
      Object.values(REQUESTS)
        .filter((request) => request.to === to)
        .map(({ as }) => [as, (from: Sender) => void heard.push({ method: as, from })]),
    );
  const router = createRouter({
    main: table("main") as unknown as MainHandlers,
    link: table("link") as unknown as LinkInterface,
  });
  let next = 1;
  const open = (kind: WindowKind, content?: Content) => {
    const id = next++;
    router.add({ id, send: () => {}, once: () => {}, on: () => {} }, kind, content);
    return { id, origin: WINDOWS[kind].origin as string | undefined };
  };
  return { router, heard, open };
}

test("the router holds a set-up's window to its binding, and gives its handler the channel and bot", async () => {
  const h = harness();
  const from = h.open("form", setUp());
  await h.router.route(from, "setup:step", [{ step: "started" }]);
  await h.router.route(from, "channels:send", [message({ folder: "/srv/a" })]);
  assert.deepEqual(
    h.heard.map((entry) => [entry.method, entry.from.binding]),
    [
      ["setupStep", BOUND_TO],
      ["send", BOUND_TO],
    ],
  );
  for (const [channel, argument] of [
    ["channels:send", { message: { is: "text", channel: ID, text: "hi", files: [] } }],
    ["channels:send", message({ bypass: true, channel: THIRD })],
    ["channels:delete", { channel: ID }],
    ["channels:create", { name: "general" }],
    ["channels:delete-messages", { channel: ID, targets: [REF] }],
    ["window:open", { content: setUp() }],
  ] as const)
    await assert.rejects(
      h.router.route(from, channel, [argument]),
      new RegExp(`refused: ${channel} \\(not allowed\\)`),
    );
  assert.equal(h.heard.length, 2);
});

test("setup:step is refused to every window that is no set-up", async () => {
  const h = harness();
  // The phone's page draws the set-up's screen itself; the main process follows the screen it shows (`phone-main.test.ts`).
  const windows = [
    ...(Object.keys(WINDOWS) as WindowKind[])
      .filter((kind) => kind !== "phone")
      .map((kind) => h.open(kind)),
    ...[...OTHERS.map(form), SETTINGS].map((content) => h.open("form", content)),
  ];
  for (const from of windows)
    await assert.rejects(
      h.router.route(from, "setup:step", [{ step: "done" }]),
      /refused: setup:step \(not allowed\)/,
    );
  assert.deepEqual(h.heard, []);
});
