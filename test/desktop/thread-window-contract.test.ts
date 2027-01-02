/**
 * The contract of a thread's own window (`app/host-interface.ts`, #115): what it is opened with, the page it is, what it may send and
 * hear. What the main process does with it is `window/thread-windows.window.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bindingOf,
  type Channel,
  type Content,
  EVENT_METHODS,
  EVENT_STATE,
  REQUESTS,
  senderMayCall,
  WINDOWS,
} from "../../app/host-interface.ts";
import { KINDS } from "./fake-host.ts";
import { FILE_OPEN, GOOD, ID, NOTE, OTHER, PANEL_FIELDS } from "./good-arguments.ts";

const KEY = `${"cd".repeat(32)}${"ef".repeat(16)}`;
const THREAD: Content = { kind: "thread", channel: ID, thread: KEY };
const may = (request: Channel, argument: unknown) =>
  senderMayCall("thread", null, request, argument);
const open = (content: unknown) => REQUESTS["window:open"].arg.is({ content });

test("a thread's window is opened with its channel and thread, and the position of a message of it where a search result or a task names one", () => {
  assert.equal(open(THREAD), true);
  assert.equal(open({ ...THREAD, position: 12 }), true);
  assert.equal(open({ ...THREAD, position: 0 }), true, "the top");
  assert.equal(open({ ...THREAD, position: 2 ** 40 }), true);
  assert.equal(open({ ...THREAD, position: 12, exact: true }), true);
  assert.equal(open({ ...THREAD, position: 12, exact: true, words: "found" }), true);
  assert.equal(open({ ...THREAD, position: 12, words: "w".repeat(200) }), true);
  for (const bad of [
    { kind: "thread", channel: ID },
    { kind: "thread", thread: KEY },
    { ...THREAD, channel: ID.slice(2) },
    { ...THREAD, thread: "" },
    { ...THREAD, thread: "t".repeat(201) },
    { ...THREAD, position: -1 },
    { ...THREAD, position: 1.5 },
    { ...THREAD, position: "12" },
    { ...THREAD, position: 2 ** 40 + 1 },
    { ...THREAD, row: "l12" },
    { ...THREAD, unfold: "l12" },
    { ...THREAD, words: "" },
    { ...THREAD, words: "w".repeat(201) },
    { ...THREAD, words: 3 },
    { ...THREAD, inChannel: true },
    { ...THREAD, position: 12, exact: "yes" },
  ])
    assert.equal(open(bad), false, JSON.stringify(bad));
  assert.deepEqual(bindingOf(THREAD), { channel: ID, thread: KEY }, "its own thread");
});

test("a thread's window has its own page, opens 640 wide and is never narrower than the panel nor lower than 400", () => {
  const spec = WINDOWS.thread;
  assert.equal(spec.origin, "app://thread");
  assert.equal(spec.entry, "thread-window");
  assert.equal((spec.size as { width: number }).width, 640);
  assert.deepEqual(spec.least, { width: 320, height: 400 });
});

test("a thread's window may send this list and no other request", () => {
  assert.deepEqual(
    [...WINDOWS.thread.may].sort(),
    [
      ...["channels:acknowledge", "channels:alone", "channels:delete-messages", "channels:send"],
      "clipboard:write",
      ...["composer:attach", "composer:close-update", "composer:dismiss", "composer:draft"],
      "composer:remove",
      ...["composer:send", "composer:set", "composer:settled", "composer:tick", "dialog:open"],
      "dialog:save",
      ...["emoji:show", "file:preview", "file:preview-close", "files:fetch", "history:floor"],
      ...["history:page", "link:open", "link:sync", "menu:pop", "prefs:get", "prefs:set"],
      ...["tabs:join", "tabs:report", "window:attach", "window:close"],
      ...["window:content", "window:open", "window:show-main"],
    ].sort(),
  );
  // It never drops: the pages it loaded go when the main window next leaves the channel.
  assert.equal(may("history:drop", GOOD["history:drop"]?.[0]), false);
});

test("a thread's window hears its content, its composer, the Edit menu, whether it is seen and the live events", () => {
  assert.deepEqual(
    [...WINDOWS.thread.hears].sort(),
    [
      ...["composer:changed", "link:channels", "link:devices", "link:light", "link:present"],
      ...["link:reading", "prefs:changed", "window:content-changed"],
      ...["window:edit", "window:seen", "window:tabbed", "window:view"],
    ].sort(),
  );
});

test("the attach request is a thread window's alone, to the main process, with no argument", () => {
  const request = REQUESTS["window:attach"];
  assert.deepEqual([request.to, request.as, request.arg], ["main", "attachThread", null]);
  for (const kind of KINDS)
    assert.equal(senderMayCall(kind, null, "window:attach", undefined), kind === "thread", kind);
});

test("the detached set is a state of the main window, and a page's being seen an announcement of its own", () => {
  assert.equal(EVENT_METHODS["threads:detached"], "onDetached");
  assert.equal(EVENT_METHODS["window:seen"], "onSeen");
  assert.equal(EVENT_STATE["threads:detached"], true);
  assert.equal(EVENT_STATE["window:seen"], false);
  const hears = (event: string) =>
    KINDS.filter((kind) => (WINDOWS[kind].hears as readonly string[]).includes(event));
  assert.deepEqual(hears("threads:detached"), ["main"]);
  assert.deepEqual(hears("window:seen"), ["thread"]);
});

test("a thread's window opens a file's window, as the main window does", () => {
  for (const argument of FILE_OPEN) assert.equal(may("window:open", argument), true);
});

test("a thread's window sends a panel's fields, by which a file's path is read", () => {
  for (const [field, value] of Object.entries(PANEL_FIELDS)) {
    const message = { is: "control", channel: ID, bot: ID, files: [], [field]: value };
    assert.equal(may("channels:send", { message }), true, field);
  }
});

test("a thread's window writes the thread's note", () => {
  assert.equal(may("channels:send", NOTE), true);
});

test("a thread's window picks files into its composer's draft", () => {
  const place = { channel: ID, thread: KEY };
  assert.equal(may("dialog:open", { purpose: "attachments", place }), true);
});

test("a thread's window sends no new thread's start, as no page does", () => {
  const message = {
    is: "prompt",
    channel: ID,
    bot: ID,
    text: "t",
    files: [],
    start: { model: "opus", effort: "high", mode: "normal" },
  };
  assert.equal(may("channels:send", { message }), false);
});

test("a thread's window stores the read marks and no other setting", () => {
  const read = { floor: 0, marks: { [`${ID}/${KEY}`]: 1 } };
  assert.equal(may("prefs:set", { read }), true);
  assert.equal(may("prefs:set", {}), true);
  for (const bad of [
    { appearance: "Dark" },
    { notifications: false },
    { read, appearance: "Dark" },
    { read, lastChannel: ID },
    // A key with no value still replaces what is held.
    { read, menuBarItem: undefined },
  ]) {
    assert.equal(REQUESTS["prefs:set"].arg.is(bad), true, JSON.stringify(bad));
    assert.equal(may("prefs:set", bad), false, JSON.stringify(bad));
  }
  assert.equal(senderMayCall("main", null, "prefs:set", { appearance: "Dark" }), true);
});

test("a thread's window opens no new thread from its composer: its send is the thread's", () => {
  const send = {
    place: { channel: ID, thread: KEY },
    generation: 0,
    message: { is: "prompt", channel: ID, bot: "cd".repeat(32), text: "x" },
    files: [],
    newThread: true,
  };
  assert.equal(REQUESTS["composer:send"].arg.is(send), true);
  assert.equal(may("composer:send", send), false);
  assert.equal(senderMayCall("main", null, "composer:send", send), true);
  assert.equal(senderMayCall("composer", null, "composer:send", send), true);
  const reply = {
    ...send,
    newThread: false,
    message: { ...send.message, thread: { device: "cd".repeat(32), name: "ef".repeat(16) } },
  };
  assert.equal(REQUESTS["composer:send"].arg.is(reply), true);
  assert.equal(may("composer:send", reply), true);
});

test("a thread's window asks of the main window its own thread's conversation, and nothing else", () => {
  const ask = (argument: unknown, binding = bindingOf(THREAD)) =>
    senderMayCall("thread", binding, "window:show-main", argument);
  const own = { channel: ID, thread: KEY, inChannel: true };
  assert.equal(ask(own), true);
  for (const bad of [
    { ...own, channel: OTHER },
    { ...own, thread: `${"ab".repeat(32)}${"01".repeat(16)}` },
    { ...own, inChannel: false },
    { channel: ID, thread: KEY },
    { channel: ID, inChannel: true },
    { thread: KEY, inChannel: true },
    { inChannel: true },
    {},
  ]) {
    assert.equal(REQUESTS["window:show-main"].arg.is(bad), true, JSON.stringify(bad));
    assert.equal(ask(bad), false, JSON.stringify(bad));
  }
  assert.equal(ask(own, null), false, "a window held to no thread");
});

// The ticks are the main window's: a thread's composer shows them as chips, and its one act on them is to remove one.
test("a thread's window only unticks, and only in its own thread's draft", () => {
  const tick = (on: boolean, more: object = {}, binding = bindingOf(THREAD)) => {
    const argument = {
      place: { channel: ID, thread: KEY, ...more },
      source: { bot: ID },
      item: { is: "path", path: "/w/a.ts" },
      on,
    };
    assert.equal(REQUESTS["composer:tick"].arg.is(argument), true, JSON.stringify(argument));
    return senderMayCall("thread", binding, "composer:tick", argument);
  };
  assert.equal(tick(false), true);
  assert.equal(tick(true), false, "no tick of its own");
  assert.equal(tick(false, { channel: OTHER }), false);
  assert.equal(tick(false, { thread: `${"ab".repeat(32)}${"01".repeat(16)}` }), false);
  assert.equal(tick(false, { thread: undefined }), false, "the channel's own place");
  assert.equal(tick(false, { panel: true }), false, "a new thread's draft");
  assert.equal(tick(false, {}, null), false, "a window held to no thread");
});

// Its own `window:show-main` is the one way to the main window: `window:open` of the main window's content asks the same, unbound.
test("a thread's window opens no main window by `window:open`, on any conversation", () => {
  const open = (content: unknown) =>
    senderMayCall("thread", bindingOf(THREAD), "window:open", { content });
  for (const content of [
    { kind: "main", channel: OTHER, thread: KEY, inChannel: true },
    { kind: "main", channel: ID, thread: KEY, inChannel: true },
    { kind: "main", channel: ID, thread: KEY },
    { kind: "main", channel: OTHER },
  ]) {
    assert.equal(REQUESTS["window:open"].arg.is({ content }), true, JSON.stringify(content));
    assert.equal(open(content), false, JSON.stringify(content));
  }
  assert.equal(open(THREAD), true, "a thread's window it still opens");
  for (const argument of GOOD["window:open"] ?? []) {
    const { kind } = (argument as { content: { kind: string } }).content;
    assert.equal(may("window:open", argument), kind !== "main", kind);
  }
});

// A call's path is asked in the thread's channel, and its composer is a thread's: no first mention, no panel's items. Of a channel it
// asks only whether the person is alone in it, before a shown agent asks in the Panels channel (#617).
test("a thread's window touches no channel and no section, and sends no set-up, start or address", () => {
  for (const request of [
    ...["channels:create", "channels:own-alone-named", "sections:arrange"],
    ...["composer:address", "composer:setup", "composer:start"],
  ] as Channel[]) {
    assert.ok(GOOD[request]?.length, request);
    for (const argument of GOOD[request] ?? []) {
      assert.equal(may(request, argument), false, request);
      assert.equal(senderMayCall("main", null, request, argument), true, `main ${request}`);
    }
  }
});

test("a thread's page reports its tab's title, mark, work and status, and no other kind may", () => {
  const request = REQUESTS["tabs:report"];
  assert.deepEqual([request.to, request.as], ["main", "reportTab"]);
  for (const kind of KINDS)
    assert.equal(
      senderMayCall(kind, null, "tabs:report", { title: "go", mark: "waiting" }),
      kind === "thread",
      kind,
    );
  for (const bad of [
    undefined,
    {},
    { mark: "unread" },
    { title: 1, mark: "unread" },
    { title: "go", mark: "yes" },
    { title: "go", mark: true },
    { title: "t".repeat(1001), mark: "waiting" },
    { title: "go", mark: "unread", more: 1 },
    { title: "go", work: "waiting" },
    { title: "go", work: true },
    { title: "go", status: "active" },
    { title: "go", status: "To verify" },
  ])
    assert.equal(request.arg.is(bad), false, JSON.stringify(bad));
  for (const good of [
    { title: "go" },
    { title: "go", mark: "unread" },
    { title: "t".repeat(1000), mark: "waiting" },
    { title: "go", work: "running" },
    { title: "go", work: "still", status: "verify" },
    { title: "go", mark: "unread", status: "publish" },
    { title: "go", status: "done" },
  ])
    assert.equal(request.arg.is(good), true, JSON.stringify(good));
});

test("the host of the thread windows has a page of its own, the size of a thread's, which asks for its tabs and hears their list", () => {
  const spec = WINDOWS["thread-frame"];
  assert.equal(spec.origin, "app://thread-frame");
  assert.equal(spec.entry, "thread-frame");
  assert.deepEqual(spec.size, WINDOWS.thread.size);
  assert.deepEqual(spec.least, WINDOWS.thread.least);
  assert.deepEqual([...spec.may].sort(), [
    "menu:pop",
    "tabs:close",
    "tabs:join",
    "tabs:reorder",
    "tabs:select",
    "tabs:tear",
  ]);
  assert.deepEqual([...spec.hears], ["tabs:changed"]);
});

const TAB_REQUESTS = {
  "tabs:select": ["selectTab", { id: 11 }],
  "tabs:close": ["closeTab", { id: 11 }],
  "tabs:reorder": ["reorderTab", { id: 11, index: 2 }],
  "tabs:tear": ["tearTab", { id: 11, x: -1440, y: 30 }],
  "tabs:join": ["joinTab", { id: 11 }],
} as const;

test("the strip may ask for each of its tab requests; a thread's page may only drop a tab on its window, and no other kind may ask any", () => {
  for (const [request, [as, argument]] of Object.entries(TAB_REQUESTS)) {
    const channel = request as keyof typeof TAB_REQUESTS;
    assert.deepEqual([REQUESTS[channel].to, REQUESTS[channel].as], ["main", as]);
    for (const kind of KINDS)
      assert.equal(
        senderMayCall(kind, null, channel, argument),
        kind === "thread-frame" || (kind === "thread" && channel === "tabs:join"),
        `${kind} ${channel}`,
      );
  }
});

test("a tab request names a tab by a positive id and a point by whole numbers, and nothing else", () => {
  for (const [request, [, argument]] of Object.entries(TAB_REQUESTS)) {
    const shape = REQUESTS[request as keyof typeof TAB_REQUESTS].arg;
    assert.equal(shape.is(argument), true, request);
    for (const bad of [
      undefined,
      {},
      { ...argument, id: 0 },
      { ...argument, id: -3 },
      { ...argument, id: 1.5 },
      { ...argument, id: "11" },
      { ...argument, id: 2 ** 31 },
      { ...argument, more: 1 },
    ])
      assert.equal(shape.is(bad), false, `${request} ${JSON.stringify(bad)}`);
  }
  const reorder = REQUESTS["tabs:reorder"].arg;
  for (const bad of [{ id: 1, index: -1 }, { id: 1, index: 1.5 }, { id: 1, index: "0" }, { id: 1 }])
    assert.equal(reorder.is(bad), false, JSON.stringify(bad));
  const tear = REQUESTS["tabs:tear"].arg;
  for (const bad of [
    { id: 1, x: 1.5, y: 0 },
    { id: 1, x: 0 },
    { id: 1, x: 2e6, y: 0 },
    { id: 1, x: 0, y: -2e6 },
    { id: 1, x: NaN, y: 0 },
  ])
    assert.equal(tear.is(bad), false, JSON.stringify(bad));
});

test("a thread's page is told its own view's id, once, and no other kind hears it", () => {
  assert.equal(EVENT_METHODS["window:view"], "onView");
  assert.equal(EVENT_STATE["window:view"], false);
  assert.deepEqual(
    KINDS.filter((kind) => (WINDOWS[kind].hears as readonly string[]).includes("window:view")),
    ["thread"],
  );
});

test("a thread's page is told whether its window holds several tabs, and the strip alone hears its tab list", () => {
  assert.equal(EVENT_METHODS["window:tabbed"], "onTabbed");
  assert.equal(EVENT_METHODS["tabs:changed"], "onTabs");
  assert.equal(EVENT_STATE["window:tabbed"], false);
  assert.equal(EVENT_STATE["tabs:changed"], false);
  const hears = (event: string) =>
    KINDS.filter((kind) => (WINDOWS[kind].hears as readonly string[]).includes(event));
  assert.deepEqual(hears("window:tabbed"), ["thread"]);
  assert.deepEqual(hears("tabs:changed"), ["thread-frame"]);
});
