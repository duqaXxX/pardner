/**
 * The set-up window of a bot in a channel (P6, unit U0): the window that sends `/bind` and what new
 * threads start with (`/model`, `/effort`, `/advisor`, `/plan`, `/bypass`), so it is bound to the channel
 * and bot it was opened with and may send those words and nothing else; what it tells the composing windows (`setup:step`, `setup:changed`); and who may open
 * it. Each refusal has its own case, here against the contract and the router; the one form window of
 * the main process is `form-window.window.ts`'s.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bindingOf,
  type Channel,
  type Content,
  EVENT_METHODS,
  EVENT_STATE,
  type Events,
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
import { SessionWord } from "../../../app/pages/shared/reading/session-settings.ts";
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
  ...["channels:create", "channels:alone", "channels:own-alone-named", "channels:set-name"],
  ...[
    "channels:delete",
    "bots:set-note",
    "bots:set-card",
    "dialog:open",
    "window:fit",
    "link:sync",
  ],
  ...["window:content", "window:close", "menu:pop", "clipboard:write", "link:open", "prefs:get"],
  ...["channels:send", "channels:delete-messages", "channels:acknowledge"],
] as Channel[];

const message = (text: string, over: Record<string, unknown> = {}) => ({
  message: { is: "prompt", ...BOUND_TO, text, files: [], control: true, ...over },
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

test("a set-up's window sends each of its words, to its bot in its channel", () => {
  for (const text of [
    "/bind /srv/projects/a",
    "/bind /srv/a b/ünï cödé/😀‍👩 ",
    "/bind ./~notes",
    "/bind ./ leading",
    `/bind /${"a".repeat(4095)}`,
    `/bind /${"😀".repeat(4095)}`,
    "/model opus",
    "/model default",
    "/model claude-opus[1m]",
    `/model ${"m".repeat(128)}`,
    "/effort high",
    `/effort ${"e".repeat(64)}`,
    "/advisor opus",
    "/advisor off",
    `/advisor ${"a".repeat(128)}`,
    "/plan on",
    "/plan off",
    "/bypass on",
    "/bypass off",
  ])
    assert.equal(may(message(text)), true, JSON.stringify(text.slice(0, 40)));
  // Empty lists of images and a flag that is off say what their absence says (`writers.ts`).
  assert.equal(may(message("/bypass on", { images: [], open: false })), true);
});

test("every word the set-up's pickers write is one its window may send", () => {
  const words = [
    SessionWord.model("opus"),
    SessionWord.effort("high"),
    SessionWord.advisor("opus"),
    SessionWord.advisor(undefined),
    ...[true, false].flatMap((on) => [SessionWord.plan(on), SessionWord.bypass(on)]),
  ];
  for (const text of words) assert.equal(may(message(text)), true, text);
});

test("a set-up's window is refused every other word", () => {
  for (const text of [
    "",
    "hello",
    "!ls",
    "/bind",
    "/bind ",
    "/bind  /srv",
    "/bind\t/srv",
    "/binding /srv",
    "/Bind /srv",
    " /bind /srv",
    "/unbind",
    "/stop",
    "/rewind",
    "/open /srv/a",
    "/compact",
    "/model",
    "/model ",
    "/effort",
    "/effort ",
    "/advisor",
    "/advisor ",
    "/advisor  off",
    "/advisor opus\n/bypass on",
    "/advisor opus\r!ls",
    "/advisor opus\u2028/bypass on",
    "/advisor opus\u0085!ls",
    "/advisor \u0085opus",
    "/advisor \0opus",
    `/advisor ${"a".repeat(129)}`,
    "/plan",
    "/bypass",
    "/bypass ON",
    "/bypass maybe",
    "/bypass  on",
    "/bypass on ",
    "/bypass on now",
    "/plan on\n",
    "/plan on\n!ls",
    "/bind /srv\n/bypass on",
    "/bind /srv\r!ls",
    "/bind /srv\u2028/bypass on",
    "/bind /srv\u2029!ls",
    "/bind /srv\0",
    "/model opus\n/bypass on",
    "/effort high\u0085!ls",
    "x\n/bypass on",
    `/bind /${"a".repeat(4096)}`,
    `/model ${"m".repeat(129)}`,
    `/effort ${"e".repeat(65)}`,
  ])
    assert.equal(may(message(text)), false, JSON.stringify(text.slice(0, 40)));
});

test("a set-up's window is refused a word that is not that one shape", () => {
  const word = "/bypass on";
  assert.equal(may(message(word)), true, "the control");
  for (const [what, over] of Object.entries({
    "another channel": { channel: THIRD },
    "another bot": { bot: THIRD },
    "the bot as the channel": { channel: OTHER },
    "the channel as the bot": { bot: ID },
    "no control flag": { control: undefined },
    "a control flag that is off": { control: false },
    "a thread": { thread: REF },
    "a file": { files: [FILE] },
    "an image": { images: [{ name: "a.png" }] },
    "a panel": { panel: "files" },
    "an empty panel": { panel: "" },
    "a subject": { about: ABOUT },
    "an open flag": { open: true },
  }))
    assert.equal(may(message(word, over)), false, what);
  // Not a prompt: a text for the channel's people, and a bot's request answered.
  assert.equal(
    may({ message: { is: "text", channel: ID, text: word, files: [] } }),
    false,
    "a text",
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

test("a set-up's window sends its step, its words and what a window needs, and no other request", () => {
  const allowed = [
    ...["setup:step", "link:sync", "window:fit", "channels:send"],
    ...["window:content", "window:close", "menu:pop", "clipboard:write", "link:open", "prefs:get"],
  ];
  for (const channel of Object.keys(REQUESTS) as Channel[]) {
    const arguments_ = channel === "channels:send" ? [message("/plan on")] : goods(channel);
    for (const argument of arguments_)
      assert.equal(
        senderMayCall("form", BOUND_TO, channel, argument),
        allowed.includes(channel),
        `${channel} ${JSON.stringify(argument)?.slice(0, 80)}`,
      );
  }
});

test("the other forms stay as they were: no word is refused them, and none of them tells a step or opens a window", () => {
  for (const content of [undefined, ...OTHERS.map(form), SETTINGS]) {
    const binding = content === undefined ? null : bindingOf(content);
    const what = content?.kind === "form" ? content.form.is : "no content";
    for (const channel of FORM_REQUESTS)
      for (const argument of goods(channel))
        assert.equal(senderMayCall("form", binding, channel, argument), true, `${what} ${channel}`);
    assert.equal(
      senderMayCall("form", binding, "channels:send", message("/rewind", { channel: THIRD })),
      true,
      what,
    );
    for (const argument of goods("setup:step"))
      assert.equal(senderMayCall("form", binding, "setup:step", argument), false, what);
    if (content !== SETTINGS)
      for (const argument of goods("window:open"))
        assert.equal(senderMayCall("form", binding, "window:open", argument), false, what);
  }
  // The form kind gained those two requests with the set-up, then a bot's picture to convert (P9), then the message window's Send, and no other.
  assert.deepEqual(
    [...WINDOWS.form.may].sort(),
    [...FORM_REQUESTS, "setup:step", "window:open", "picture:convert", "start:send"].sort(),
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
  assert.equal(senderMayCall("composer", null, "channels:send", message("/rewind")), true);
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

test("setup:changed is heard by the windows that compose, and is no state", () => {
  assert.equal(EVENT_METHODS["setup:changed"], "onSetupChanged");
  assert.equal(EVENT_STATE["setup:changed"], false);
  const hearers = (Object.keys(WINDOWS) as WindowKind[]).filter((kind) =>
    (WINDOWS[kind].hears as readonly string[]).includes("setup:changed"),
  );
  assert.deepEqual(hearers, ["main", "composer", "thread", "phone"]);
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
  const sent: { id: number; channel: string; payload: unknown }[] = [];
  const destroyed = new Map<number, () => void>();
  const loaded = new Map<number, () => void>();
  let next = 1;
  const open = (kind: WindowKind, content?: Content) => {
    const id = next++;
    router.add(
      {
        id,
        send: (channel, payload) => sent.push({ id, channel, payload }),
        once: (_event, listener) => destroyed.set(id, listener),
        on: (_event, listener) => loaded.set(id, listener),
      },
      kind,
      content,
    );
    return { id, origin: WINDOWS[kind].origin as string | undefined };
  };
  return {
    router,
    heard,
    sent,
    open,
    close: (id: number) => destroyed.get(id)?.(),
    load: (id: number) => loaded.get(id)?.(),
  };
}

test("the router holds a set-up's window to its binding, and gives its handler the channel and bot", async () => {
  const h = harness();
  const from = h.open("form", setUp());
  await h.router.route(from, "setup:step", [{ step: "started" }]);
  await h.router.route(from, "channels:send", [message("/bind /srv/a")]);
  assert.deepEqual(
    h.heard.map((entry) => [entry.method, entry.from.binding]),
    [
      ["setupStep", BOUND_TO],
      ["send", BOUND_TO],
    ],
  );
  for (const [channel, argument] of [
    ["channels:send", message("/rewind")],
    ["channels:send", message("/bypass on", { channel: THIRD })],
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

test("a set-up's window that closes is told to the composing windows, with its channel and bot", () => {
  const h = harness();
  const kinds = (Object.keys(WINDOWS) as WindowKind[]).map((kind) => ({ kind, ...h.open(kind) }));
  const others = [...OTHERS.map(form), SETTINGS].map((content) => h.open("form", content));
  const window = h.open("form", setUp(ID, OTHER, "change"));
  for (const other of others) h.close(other.id);
  assert.deepEqual(h.sent, [], "another form that closes says nothing");
  h.close(window.id);
  const hearers = kinds.filter(({ kind }) =>
    ["main", "composer", "thread", "phone"].includes(kind),
  );
  assert.deepEqual(
    h.sent,
    hearers.map(({ id }) => ({
      id,
      channel: "setup:changed",
      payload: { ...BOUND_TO, step: "closed" },
    })),
  );
});

test("a window loaded after a step hears none of it", () => {
  const h = harness();
  const window = h.open("form", setUp());
  const changed: Events["setup:changed"] = { ...BOUND_TO, step: "started" };
  h.router.deliver("setup:changed", changed);
  h.router.deliver("setup:changed", { ...BOUND_TO, step: "done" });
  h.close(window.id);
  h.sent.length = 0;
  for (const kind of ["main", "composer"] as const) h.load(h.open(kind).id);
  assert.deepEqual(h.sent, []);
});
