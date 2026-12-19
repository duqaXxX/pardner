/**
 * The contract of a thread's own window (`desktop/host-interface.ts`, #115): what it is opened with, the page it is, what it may send and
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
  type WindowKind,
} from "../../desktop/host-interface.ts";
import { FILE_OPEN, GOOD, ID, NOTE, OTHER, PANEL_FIELDS, REF } from "./good-arguments.ts";

const KINDS = Object.keys(WINDOWS) as WindowKind[];
const KEY = `${"cd".repeat(32)}${"ef".repeat(16)}`;
const THREAD: Content = { kind: "thread", channel: ID, thread: KEY };
const may = (request: Channel, argument: unknown) =>
  senderMayCall("thread", null, request, argument);
const open = (content: unknown) => REQUESTS["window:open"].arg.is({ content });

test("a thread's window is opened with its channel and thread, and a row and its fold where a search result names them", () => {
  assert.equal(open(THREAD), true);
  assert.equal(open({ ...THREAD, row: "l12" }), true);
  assert.equal(open({ ...THREAD, row: "l12", unfold: "l12" }), true);
  assert.equal(open({ ...THREAD, row: "l12", exact: true }), true);
  assert.equal(open({ ...THREAD, row: "r".repeat(200), unfold: "u".repeat(200) }), true);
  for (const bad of [
    { kind: "thread", channel: ID },
    { kind: "thread", thread: KEY },
    { ...THREAD, channel: ID.slice(2) },
    { ...THREAD, thread: "" },
    { ...THREAD, thread: "t".repeat(201) },
    { ...THREAD, row: "" },
    { ...THREAD, row: "r".repeat(201) },
    { ...THREAD, unfold: "u".repeat(201) },
    { ...THREAD, inChannel: true },
    { ...THREAD, row: "l12", exact: "yes" },
  ])
    assert.equal(open(bad), false, JSON.stringify(bad));
  assert.equal(bindingOf(THREAD), null, "it is bound to nothing");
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
      ...["channels:acknowledge", "channels:delete-messages", "channels:send", "clipboard:write"],
      ...["composer:attach", "composer:dismiss", "composer:draft", "composer:remove"],
      ...["composer:send", "composer:set", "composer:settled", "dialog:open", "dialog:save"],
      ...["emoji:show", "file:preview", "file:preview-close", "files:fetch", "history:floor"],
      ...["history:page", "link:open", "link:sync", "menu:pop", "prefs:get", "prefs:set"],
      ...["versions:banner", "window:attach", "window:close", "window:content", "window:open"],
    ].sort(),
  );
  // It never drops: the pages it loaded go when the main window next leaves the channel.
  assert.equal(may("history:drop", GOOD["history:drop"]?.[0]), false);
});

test("a thread's window hears its content, its composer, a set-up, the Edit menu, its minimising and the live events", () => {
  assert.deepEqual(
    [...WINDOWS.thread.hears].sort(),
    [
      ...["composer:changed", "link:channels", "link:devices", "link:light", "link:present"],
      ...["link:reading", "link:relay", "prefs:changed", "setup:changed", "window:content-changed"],
      ...["window:edit", "window:minimised"],
    ].sort(),
  );
});

test("the attach request is a thread window's alone, to the main process, with no argument", () => {
  const request = REQUESTS["window:attach"];
  assert.deepEqual([request.to, request.as, request.arg], ["main", "attachThread", null]);
  for (const kind of KINDS)
    assert.equal(senderMayCall(kind, null, "window:attach", undefined), kind === "thread", kind);
});

test("the detached set is a state of the main window, and a window's minimising an announcement of its own", () => {
  assert.equal(EVENT_METHODS["threads:detached"], "onDetached");
  assert.equal(EVENT_METHODS["window:minimised"], "onMinimised");
  assert.equal(EVENT_STATE["threads:detached"], true);
  assert.equal(EVENT_STATE["window:minimised"], false);
  const hears = (event: string) =>
    KINDS.filter((kind) => (WINDOWS[kind].hears as readonly string[]).includes(event));
  assert.deepEqual(hears("threads:detached"), ["main"]);
  assert.deepEqual(hears("window:minimised"), ["thread"]);
});

test("a thread's window opens a file's window, as the main window does", () => {
  for (const argument of FILE_OPEN) assert.equal(may("window:open", argument), true);
});

test("a thread's window sends a panel's fields, by which a file's path is read", () => {
  for (const [field, value] of Object.entries(PANEL_FIELDS)) {
    const message = { is: "prompt", channel: ID, bot: ID, text: "t", files: [], [field]: value };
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

// A call's path is asked in the thread's channel, and its composer is a thread's: no first mention, no panel's items.
test("a thread's window touches no channel and no section, and sends no set-up, start or panel's item", () => {
  for (const request of [
    ...["channels:create", "channels:alone", "channels:own-alone-named", "sections:arrange"],
    ...["composer:tick", "composer:address", "composer:setup", "composer:start"],
  ] as Channel[]) {
    assert.ok(GOOD[request]?.length, request);
    for (const argument of GOOD[request] ?? []) {
      assert.equal(may(request, argument), false, request);
      assert.equal(senderMayCall("main", null, request, argument), true, `main ${request}`);
    }
  }
});
