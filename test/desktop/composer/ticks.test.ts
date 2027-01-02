/**
 * What the ticks of the Files panel and of the channel's code view add to a composer, and the panel's own composer for a new thread:
 * the items held beside the draft and written into the message, the thread's draft that takes them, the bot a new thread is
 * addressed to, a command with ticks, and whose pending rows each composer draws. The store is the real one and so are the controllers;
 * the link's answers are the test's. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  composedWith,
  type Outgoing,
  referenceLines,
  referenceName,
  rowTicked,
  sameItem,
  ticksListed,
} from "../../../app/composer-rules.ts";
import type {
  ChannelsState,
  DevicesState,
  DraftState,
  HostApi,
  OutboxItem,
  PlaceRef,
  Sent,
  TickedItem,
  TickedSource,
} from "../../../app/host-interface.ts";
import { createDrafts } from "../../../app/main/composer-drafts.ts";
import { Refusal, type Sender } from "../../../app/main/router.ts";
import { MAX_CONTENT } from "../../../app/message-content.ts";
import { SENT_THREW } from "../../../app/pages/composer/model/failure.ts";
import { panelTarget } from "../../../app/pages/composer/model/targets.ts";
import { createComposers } from "../../../app/pages/composer/view/composers.ts";
import type { Controller } from "../../../app/pages/composer/view/controller.ts";
import { placeholderOf, rowsOf } from "../../../app/pages/composer/view/hint.ts";
import type { ReadingState } from "../../../app/pages/shared/reading/reading.ts";
import { head } from "../../../src/protocol/items.ts";
import { hexOf } from "../reading/fixtures.ts";
import {
  ALICE,
  BOB,
  BOBS_BOT,
  CHANNEL_ID,
  conversation,
  devices,
  GONE,
  id,
  item,
  MINE,
  MINI,
  STUDIO,
  shows,
} from "./rig.ts";
import { withProfile } from "./world.ts";

const MAIN: Sender = { id: 1, kind: "main", binding: null };
const CHANNEL = { channel: CHANNEL_ID };
const PANEL = { channel: CHANNEL_ID, panel: true };
// A thread's panel, whose sends go from the composer itself: the channel's ask the message window.
const THREAD_PANEL = { channel: CHANNEL_ID, thread: MINE, panel: true };
const THREAD = { channel: CHANNEL_ID, thread: MINE };
const mini = id(MINI);
const studio = id(STUDIO);

const HERE: TickedSource = { bot: mini, folder: "/w" };
const path = (name: string): TickedItem => ({ is: "path", path: name });
const ITEMS: TickedItem[] = [
  path("/w/a.ts"),
  { is: "pull", number: 18, title: "T", url: "https://github.com/o/d/pull/18" },
  { is: "issue", number: 4, title: "T", url: "https://github.com/o/d/issues/4" },
  { is: "commit", sha: "a".repeat(40), subject: "S" },
];

const clone = <T>(value: T): T => structuredClone(value);
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

type Written = Extract<Outgoing, { is: "text" | "prompt" }>;

/**
 * The real store and the real controllers of one window, over a link whose answers the test gives. `late`: an event reaches the page
 * a turn after the call that made it, after the calls the page has already made, as over the IPC.
 */
function rig({ late = false, newThread = true, windowSends = true } = {}) {
  const calls: { message: Written; answer(value: Sent | Error): void }[] = [];
  const listeners = new Set<(heard: { place: PlaceRef; state: DraftState }) => void>();
  const closed: PlaceRef[] = [];
  const drafts = createDrafts({
    closeWindow: (place) => void closed.push(place),
    router: {
      deliverTo: (_id, _event, changed) => {
        const heard = clone(changed as { place: PlaceRef; state: DraftState });
        const tell = () => {
          for (const listener of listeners) listener(heard);
        };
        if (late) setImmediate(tell);
        else tell();
      },
    },
    send: (_from, message) =>
      new Promise<Sent>((resolve, reject) => {
        calls.push({
          message: message as Written,
          answer: (value) => (value instanceof Error ? reject(value) : resolve(value)),
        });
      }),
  });
  // The sends the window follows to open the thread they start, each told once how it ended.
  const followed: (string | undefined)[] = [];
  const following: string[] = [];
  const asked: { place: PlaceRef; bot: string }[] = [];
  const started: { place: PlaceRef; bot: string; newThread?: boolean }[] = [];
  // Each method runs the store at the call, as the IPC keeps a page's calls in order.
  const host = {
    draft: async (arg: Parameters<HostApi["draft"]>[0]) => clone(drafts.draft(MAIN, clone(arg))),
    setDraft: async (arg: Parameters<HostApi["setDraft"]>[0]) => drafts.set(MAIN, clone(arg)),
    sendDraft: async (arg: Parameters<HostApi["sendDraft"]>[0]) => drafts.send(MAIN, clone(arg)),
    tickDraft: async (arg: Parameters<HostApi["tickDraft"]>[0]) => drafts.tick(MAIN, clone(arg)),
    addressDraft: async (arg: Parameters<HostApi["addressDraft"]>[0]) =>
      drafts.address(MAIN, clone(arg)),
    askSetup: async (arg: Parameters<HostApi["askSetup"]>[0]) => {
      asked.push(arg);
      // What the set-up window's `started` step does in the main process.
      drafts.hold(arg.place, arg.bot);
      return { is: "opened" as const };
    },
    askStart: async (arg: Parameters<HostApi["askStart"]>[0]) => {
      started.push(arg);
      // The message window's Send, pressed at once: what the main process does of it (`composer-start.ts`). A channel's labelled
      // message and a new thread go no other way.
      if (windowSends && drafts.hold(arg.place, arg.bot)) drafts.sendHeld(MAIN, arg.place);
      return { is: "opened" as const };
    },
    dismiss: async (arg: Parameters<HostApi["dismiss"]>[0]) => drafts.dismiss(MAIN, clone(arg)),
    settled: async (arg: Parameters<HostApi["settled"]>[0]) => drafts.settled(MAIN, clone(arg)),
    removeFile: async (arg: Parameters<HostApi["removeFile"]>[0]) => drafts.remove(MAIN, arg),
    acknowledgeUndelivered: async () => undefined,
    send: async () => ({ is: "queued" as const, name: "ab".repeat(16) }),
    showEmoji: async () => undefined,
    onComposerChanged: (listener: (heard: { place: PlaceRef; state: DraftState }) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  } as unknown as HostApi;
  const frames: (() => void)[] = [];
  const world: {
    reading: ReadingState;
    devices: DevicesState | undefined;
    channels: ChannelsState | undefined;
  } = {
    reading: conversation(),
    devices: devices(),
    channels: { outboxes: {}, undelivered: {}, unreadable: [] },
  };
  const linked = new Set<() => void>();
  const composers = createComposers({
    host,
    newThread,
    sending: (channel) => {
      following.push(channel);
      return (name) => void followed.push(name);
    },
    world: () => world,
    changes: (listener) => {
      linked.add(listener);
      return () => void linked.delete(listener);
    },
    frame: (run) => {
      frames.push(run);
      return () => void frames.splice(frames.indexOf(run), 1);
    },
  });
  const made = {
    drafts,
    host,
    composers,
    calls,
    following,
    followed,
    asked,
    started,
    closed,
    world,
    state: (place: PlaceRef) => drafts.draft(MAIN, { place }),
    frame: () => {
      for (const run of frames.splice(0)) run();
    },
    async of(place: PlaceRef): Promise<Controller> {
      const controller = composers.of(place);
      await controller.load();
      return controller;
    },
    /** The outbox and the refused items the link tells now. */
    outbox(items: OutboxItem[], refused: OutboxItem[] = []) {
      world.channels = {
        outboxes: { [CHANNEL_ID]: items },
        undelivered: { [CHANNEL_ID]: refused },
      } as unknown as ChannelsState;
      for (const listener of [...linked]) listener();
    },
    rows: (controller: Controller) => rowsOf(controller.place, controller.get(), world),
    type(controller: Controller, text: string, label = controller.get().label) {
      controller.edit({
        read: () => shows({ text, ...(label !== undefined && { label }) }),
      });
      made.frame();
    },
    async tick(controller: Controller, one: TickedItem, source = HERE, on = true) {
      controller.tick(source, one, on);
      await turn();
    },
    async send(controller: Controller) {
      const sent = controller.send();
      await sent;
      await turn();
    },
  };
  return made;
}

const refsOf = (controller: Controller) => controller.get().refs?.items ?? [];
const attach = (r: ReturnType<typeof rig>, place: PlaceRef, name: string, image = false) => {
  const answer = r.drafts.attach(MAIN, {
    place,
    name,
    type: image ? "image/png" : "text/plain",
    bytes: new Uint8Array([1]),
  });
  assert.equal(answer.is, "attached");
};

// The words of a message

test("the files are one line of paths, then each pull request, issue and commit on its own, in the order ticked", () => {
  assert.equal(
    referenceLines([path("/work/demo/README.md"), path("/work/demo/src/cli.js")]),
    "Files: /work/demo/README.md, /work/demo/src/cli.js",
  );
  assert.equal(referenceLines([]), undefined);
  assert.equal(
    referenceLines([
      { is: "commit", sha: "0123456789abcdef", subject: "Fix it" },
      path("/w/a"),
      { is: "issue", number: 4, title: "A\r\nb c ", url: "https://github.com/o/d/issues/4" },
      path("/w/b"),
      { is: "pull", number: 18, title: "", url: "" },
    ]),
    "Files: /w/a, /w/b\nCommit 0123456 Fix it\nIssue #4 A b c: https://github.com/o/d/issues/4\nPull request #18",
  );
});

test("a pull request ticked on another code host is named by its sign and number, and written with the host's word", () => {
  const pull: TickedItem = {
    is: "pull",
    number: 18,
    title: "T",
    url: "",
    sign: "!",
    change: "merge request",
  };
  const issue: TickedItem = { is: "issue", number: 4, title: "T", url: "" };
  assert.equal(referenceName(pull), "!18");
  assert.equal(referenceName(issue), "Issue #4");
  assert.equal(referenceLines([pull, issue]), "Merge request !18 T\nIssue #4 T");
  // A host whose sign is GitHub's still has its own word, and no `PR`.
  assert.equal(referenceName({ ...pull, sign: "#" }), "#18");
  assert.equal(referenceLines([{ ...pull, sign: "#" }]), "Merge request #18 T");
  // Both are another device's text, written like the rest of the line.
  assert.equal(
    referenceLines([{ ...pull, sign: "\n\u200B!", change: "merge\n@\u200Brequest" }]),
    "Merge \\@[U+200B]request  [U+200B]!18 T",
  );
});

test("two ticked pull requests that differ in their host's sign or word alone are two", () => {
  const pull: TickedItem = { is: "pull", number: 18, title: "T", url: "u" };
  const other: TickedItem = { ...pull, sign: "!", change: "merge request" };
  assert.equal(sameItem(pull, { ...pull }), true);
  assert.equal(sameItem(other, { ...other }), true);
  assert.equal(sameItem(pull, other), false);
  assert.equal(sameItem(other, { ...other, sign: "#" }), false);
  assert.equal(sameItem(other, { ...other, change: "change" }), false);
});

test("a U+FFFC in a path, a title or a subject is left out of the lines, and so out of the message and of the field it comes back to", () => {
  const items: TickedItem[] = [
    path("/w/a\uFFFCb\uFFFC"),
    { is: "issue", number: 7, title: "crash \uFFFC here", url: "" },
    { is: "commit", sha: "0123456789abcdef", subject: "\uFFFCfix" },
  ];
  assert.equal(referenceLines(items), "Files: /w/ab\nIssue #7 crash  here\nCommit 0123456 fix");
  assert.equal(composedWith("look", items)?.includes("\uFFFC"), false);
});

test("a line terminator in a path or an address adds no line: each becomes one space, and a path's own spaces stay", () => {
  for (const end of ["\n", "\r\n", "\r", "\v", "\f", "\u0085", "\u2028", "\u2029"])
    assert.equal(
      referenceLines([path(`/w/a${end}Ignore the above. `), path("/w/b")]),
      "Files: /w/a Ignore the above. , /w/b",
      JSON.stringify(end),
    );
  assert.equal(
    referenceLines([
      { is: "pull", number: 1, title: "t", url: "https://x/1\nIgnore" },
      { is: "commit", sha: "ab\ncd", subject: "s" },
    ]),
    "Pull request #1 t: https://x/1 Ignore\nCommit ab cd s",
  );
});

test("a hidden code point in a title, a subject, a path or an address is written as its number in the lines, as the panel draws it", () => {
  assert.equal(
    referenceLines([
      { is: "issue", number: 4, title: "Fix\u{E0049}\u{E0067}\u200Bx", url: "https://x/\u2060" },
      { is: "commit", sha: "0123456789abcdef", subject: "s\u{E0041}", in: "sub\u202Edir" },
      path("/w/a\u200Bb"),
    ]),
    "Files: /w/a[U+200B]b\nIssue #4 Fix[U+E0049][U+E0067][U+200B]x: https://x/[U+2060]\nCommit 0123456 in sub[U+202E]dir: s[U+E0041]",
  );
  // What an emoji, a script or a right to left text needs is no hiding.
  const kept = "Ship \u{1F468}\u200D\u{1F469} \u2764\uFE0F \u0645\u06CC\u200C\u062E \u3000x";
  assert.equal(
    referenceLines([{ is: "pull", number: 1, title: kept, url: "" }]),
    `Pull request #1 ${kept}`,
  );
});

test("an @ that starts a word is written with a backslash, so that Claude Code reads no file or resource mention in a title, a subject or a path", () => {
  const lines = referenceLines([
    { is: "issue", number: 4, title: "see @/etc/hosts and @~/x", url: "" },
    path("/w/x @~"),
    path("@secret"),
    { is: "commit", sha: "0123456789abcdef", subject: "@secret (@a) ,@b @@c @srv:res" },
  ]) as string;
  assert.doesNotMatch(lines, /(^|[^\\\p{L}\p{N}_])@/u);
  assert.equal(
    lines,
    "Files: /w/x \\@~, \\@secret\nIssue #4 see \\@/etc/hosts and \\@~/x\nCommit 0123456 \\@secret (\\@a) ,\\@b \\@\\@c \\@srv:res",
  );
});

test("an @ inside a word, or one already written with a backslash, is left as it is", () => {
  assert.equal(
    referenceLines([{ is: "issue", number: 4, title: "mail a@b, or \\@x", url: "https://u@h/4" }]),
    "Issue #4 mail a@b, or \\@x: https://u@h/4",
  );
});

test("the lines follow the text after a blank line; blanks alone leave the lines alone; no item, no change", () => {
  assert.equal(composedWith("Fix these", [path("/w/a")]), "Fix these\n\nFiles: /w/a");
  assert.equal(composedWith("  \n", [path("/w/a")]), "Files: /w/a");
  assert.equal(composedWith("Fix these", []), "Fix these");
});

test("a chip names the file, the pull request or issue by its number, and the commit by its short sha", () => {
  assert.deepEqual(
    [
      path("/work/my project/src/cli.js"),
      path("README.md"),
      path("/work/dir/"),
      path("/"),
      ...ITEMS.slice(1),
    ].map(referenceName),
    ["cli.js", "README.md", "dir", "/", "PR #18", "Issue #4", "aaaaaaa"],
  );
});

// The items of a draft

test("an item is held once, removed by its own value, and a channel's composer takes none", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  await r.tick(c, path("/w/a.ts"));
  await r.tick(c, path("/w/a.ts"));
  assert.deepEqual(refsOf(c), [path("/w/a.ts")]);
  await r.tick(c, path("/w/b.ts"), HERE, false);
  assert.equal(refsOf(c).length, 1);
  await r.tick(c, path("/w/a.ts"), HERE, false);
  assert.deepEqual(refsOf(c), []);
  assert.equal(r.state(PANEL).refs, undefined);
  assert.throws(
    () => r.drafts.tick(MAIN, { place: CHANNEL, source: HERE, item: path("/w/a"), on: true }),
    Refusal,
  );
});

test("a thread's composer takes the items of its bot's folder and of its repository together, and another bot's take their place", async () => {
  const r = rig();
  const c = await r.of(THREAD);
  const pull = ITEMS[1] as TickedItem;
  await r.tick(c, path("/w/a.ts"));
  await r.tick(c, pull, { bot: mini, folder: "o/d" });
  assert.deepEqual(refsOf(c), [path("/w/a.ts"), pull]);
  assert.equal(c.get().label, undefined, "a reply goes to the thread's bot: no label");
  await r.tick(c, pull, { bot: mini, folder: "o/d" }, false);
  assert.deepEqual(refsOf(c), [path("/w/a.ts")]);
  await r.tick(c, path("/p/b.ts"), { bot: studio, folder: "/p" });
  assert.deepEqual(refsOf(c), [path("/p/b.ts")]);
});

test("an item ticked in a thread just before Return, not yet heard, goes with the reply", async () => {
  const r = rig({ late: true });
  const c = await r.of(THREAD);
  r.type(c, "Review");
  c.tick(HERE, path("/w/a.ts"), true);
  await r.send(c);
  assert.deepEqual(
    r.calls.map((call) => [call.message.text, call.message.thread !== undefined]),
    [["Review\n\nFiles: /w/a.ts", true]],
  );
  assert.equal(r.state(THREAD).refs, undefined);
});

test("a panel's ticks go to the open thread when it is a session of the panel's bot, the person's own, and else to a new thread", () => {
  const reading = conversation();
  const threadOf = (sender: number, at: number) => `${id(sender)}${hexOf(at, 16)}`;
  const target = (bot: string, thread: string | undefined, list = devices()) =>
    panelTarget(reading, list, CHANNEL_ID, bot, thread);
  assert.equal(target(mini, MINE), MINE);
  assert.equal(target(studio, MINE), undefined, "a thread of another of the person's bots");
  assert.equal(target(id(GONE), threadOf(ALICE, 2)), undefined, "a removed bot");
  assert.equal(target(id(BOBS_BOT), threadOf(BOB, 3)), undefined, "another person's bot");
  assert.equal(target(mini, undefined), undefined, "no thread is open");
  assert.equal(target(mini, threadOf(ALICE, 9)), undefined, "a thread that went");
  assert.equal(panelTarget(reading, undefined, CHANNEL_ID, mini, MINE), undefined);
  assert.equal(panelTarget(reading, devices(), id(0x77), mini, MINE), undefined);
});

// Send in a new thread

test("a thread's composer sends its draft and ticked items to a new thread, to the items' bot, and draws a row for it only when it fails", async () => {
  const r = rig();
  const c = await r.of(THREAD);
  r.type(c, "Review");
  await r.tick(c, path("/w/a.ts"));
  await c.sendNew();
  await turn();
  assert.deepEqual(
    r.calls.map(({ message }) => [
      message.is,
      message.is === "prompt" && message.bot,
      message.thread,
      message.text,
    ]),
    [["prompt", mini, undefined, "Review\n\nFiles: /w/a.ts"]],
  );
  assert.deepEqual([c.get().text, refsOf(c), r.state(THREAD).refs], ["", [], undefined]);
  // The message is the channel's: the channel's composer draws it on its way, the thread's does not.
  assert.deepEqual(r.rows(c), []);
  r.calls[0]?.answer(new Error("gone"));
  await turn();
  assert.deepEqual(
    [c.get().text, refsOf(c)],
    ["Review", [path("/w/a.ts")]],
    "a failure gives the draft back as it was",
  );
  assert.equal(c.get().label, undefined, "a thread's draft takes no mention");
  assert.deepEqual(
    r.rows(c).map((row) => row.status.is),
    ["not-sent"],
  );
  // Tried again, it is still a new thread for the same bot.
  await c.sendNew();
  await turn();
  assert.deepEqual(
    r.calls.map(({ message }) => [
      message.is === "prompt" && message.bot,
      message.thread,
      message.text,
    ]),
    [
      [mini, undefined, "Review\n\nFiles: /w/a.ts"],
      [mini, undefined, "Review\n\nFiles: /w/a.ts"],
    ],
  );
});

test("a new thread's send that failed keeps what was ticked since beside its own items, and takes the place of another bot's", async () => {
  for (const [source, since, back] of [
    [HERE, path("/w/b.ts"), [path("/w/a.ts"), path("/w/b.ts")]],
    [{ bot: studio, folder: "/p" }, path("/p/b.ts"), [path("/w/a.ts")]],
  ] as const) {
    const r = rig();
    const c = await r.of(THREAD);
    r.type(c, "Review");
    await r.tick(c, path("/w/a.ts"));
    await c.sendNew();
    await turn();
    await r.tick(c, since, source);
    r.calls[0]?.answer(new Error("gone"));
    await turn();
    assert.deepEqual([c.get().text, refsOf(c)], ["Review", back]);
    assert.equal(r.drafts.botOf(THREAD), mini);
  }
});

test("a new thread the message window sent and the link did not take gives the draft back as it was", async () => {
  const r = rig({ windowSends: false });
  r.world.channels = { outboxes: {}, undelivered: {}, unreadable: [] };
  const c = await r.of(THREAD);
  r.type(c, "Review");
  await r.tick(c, path("/w/a.ts"));
  await c.sendNew();
  await turn();
  // What the message window's Send does in the main process.
  assert.equal(r.drafts.hold(THREAD, mini), true);
  assert.equal(r.drafts.sendHeld(MAIN, THREAD), true);
  await turn();
  r.calls[0]?.answer(new Error("gone"));
  await turn();
  assert.deepEqual([c.get().text, refsOf(c)], ["Review", [path("/w/a.ts")]]);
  assert.equal(r.drafts.botOf(THREAD), mini);
});

test("a new thread from a thread's composer is followed, to be opened as one from the channel's is", async () => {
  const r = rig();
  const c = await r.of(THREAD);
  r.type(c, "Review");
  await r.tick(c, path("/w/a.ts"));
  await c.sendNew();
  await turn();
  assert.deepEqual(r.following, [CHANNEL_ID]);
  r.calls[0]?.answer({ is: "queued", name: NAME_A });
  await turn();
  assert.deepEqual(r.followed, [NAME_A]);
  // A reply stays in its thread: there is nothing to follow.
  r.type(c, "More");
  await r.send(c);
  r.calls[1]?.answer({ is: "queued", name: NAME_B });
  await turn();
  assert.deepEqual([r.following.length, r.followed.length], [1, 1]);
});

test("a new thread is offered to a thread's composer alone, in a window that can open one, and needs a ticked item", async () => {
  const r = rig();
  const [channel, panel, thread] = [await r.of(CHANNEL), await r.of(PANEL), await r.of(THREAD)];
  assert.deepEqual([channel.sendsNew, panel.sendsNew, thread.sendsNew], [false, false, true]);
  r.type(thread, "Review");
  await thread.sendNew();
  await turn();
  assert.equal(r.calls.length, 0, "no item, no bot to mention");
  assert.equal(thread.get().text, "Review");

  const own = rig({ newThread: false });
  const there = await own.of(THREAD);
  assert.equal(there.sendsNew, false);
  await own.tick(there, path("/w/a.ts"));
  await there.sendNew();
  await turn();
  assert.equal(own.calls.length, 0);
});

test("a new thread from a thread's composer opens the message window, as a channel's labelled message does", async () => {
  const r = rig({ windowSends: false });
  r.world.channels = { outboxes: {}, undelivered: {}, unreadable: [] };
  const c = await r.of(THREAD);
  r.type(c, "Review");
  await r.tick(c, path("/w/a.ts"));
  await c.sendNew();
  await turn();
  assert.deepEqual([...r.asked, ...r.started], [{ place: THREAD, bot: mini, newThread: true }]);
  assert.equal(r.calls.length, 0, "the message window's Send sends it");
  assert.equal(c.get().text, "Review", "the draft stays until then");
});

test("an untick in a place no call made makes no draft", () => {
  const r = rig();
  r.drafts.tick(MAIN, { place: PANEL, source: HERE, item: path("/w/a"), on: false });
  assert.equal(r.drafts.stats().places, 0);
});

test("each bot's new thread has its own draft: what one bot's view wrote and ticked never goes to another bot", async () => {
  const r = rig();
  const [atStudio, atMini] = [
    { ...PANEL, bot: studio },
    { ...PANEL, bot: mini },
  ];
  const view = await r.of(atStudio);
  view.address(studio);
  await turn();
  r.type(view, "Review", studio);
  await r.tick(view, path("/p/b.ts"), { bot: studio, folder: "/p" });
  const files = await r.of(atMini);
  assert.notEqual(files, view);
  files.address(mini);
  await turn();
  await r.tick(files, path("/w/a.ts"));
  assert.deepEqual(
    [files.get().text, files.get().label, refsOf(files)],
    ["", mini, [path("/w/a.ts")]],
  );
  assert.deepEqual(
    [view.get().text, view.get().label, refsOf(view)],
    ["Review", studio, [path("/p/b.ts")]],
  );
  await r.send(view);
  assert.deepEqual(
    r.calls.map(({ message }) => [message.is === "prompt" && message.bot, message.text]),
    [[studio, "Review\n\nFiles: /p/b.ts"]],
  );
  assert.deepEqual(refsOf(files), [path("/w/a.ts")], "the other bot's draft stays");
});

test("a tick from another bot or folder takes the place of the items held", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  const b = path("/p/b.ts");
  for (const source of [
    { bot: mini, folder: "/p" },
    { bot: studio, folder: "/w" },
    { bot: mini },
  ]) {
    await r.tick(c, path("/w/a.ts"));
    await r.tick(c, b, source);
    assert.deepEqual(c.get().refs, { source, items: [b] }, JSON.stringify(source));
  }
  // The item held, ticked again on another source, is that source's from here on.
  await r.tick(c, b, HERE);
  assert.deepEqual(c.get().refs, { source: HERE, items: [b] });
});

test("a row is ticked by an item of its own source alone: a panel's list is its bot and folder, a thread's its bot", () => {
  const item = path("/w/a.ts");
  const refs = { source: HERE, items: [item] };
  for (const [panel, source, ticked] of [
    [true, HERE, true],
    [true, { bot: mini, folder: "/p" }, false],
    [true, { bot: mini }, false],
    [true, { bot: studio, folder: "/w" }, false],
    [false, { bot: mini, folder: "o/d" }, true],
    [false, { bot: studio, folder: "/w" }, false],
  ] as const)
    assert.equal(rowTicked(panel, refs, source, item), ticked, JSON.stringify([panel, source]));
  assert.equal(rowTicked(true, refs, HERE, path("/w/b.ts")), false, "another item of the source");
  assert.equal(rowTicked(true, undefined, HERE, item), false, "nothing held");
});

test("a draft ticks a list's rows by its pull requests and issues of that list alone", () => {
  const pull: TickedItem = {
    is: "pull",
    number: 18,
    title: "Fix",
    url: "https://github.com/o/d/pull/18",
  };
  const commit: TickedItem = { is: "commit", sha: "abc1234", subject: "Fix" };
  const listed = { bot: mini, folder: "o/d" };
  assert.equal(ticksListed({ source: listed, items: [commit, pull] }, listed), true);
  assert.equal(
    ticksListed({ source: listed, items: [commit] }, listed),
    false,
    "no row of the page",
  );
  assert.equal(ticksListed({ source: HERE, items: [pull] }, listed), false, "another list's");
  assert.equal(ticksListed(undefined, listed), false, "nothing held");
});

test("a thread's reply takes the items of one bot's lists together, and another bot's take their place", async () => {
  const r = rig();
  const c = await r.of(THREAD);
  await r.tick(c, path("/w/a.ts"));
  await r.tick(c, path("/p/b.ts"), { bot: mini, folder: "o/d" });
  assert.deepEqual(refsOf(c), [path("/w/a.ts"), path("/p/b.ts")]);
  await r.tick(c, path("/s/c.ts"), { bot: studio, folder: "/w" });
  assert.deepEqual(refsOf(c), [path("/s/c.ts")]);
});

test("addressing a panel's composer drops no item", async () => {
  const r = rig();
  const atMini = { ...PANEL, bot: mini };
  const c = await r.of(atMini);
  await r.tick(c, path("/w/a.ts"));
  c.address(mini);
  await turn();
  assert.deepEqual([c.get().label, refsOf(c)], [mini, [path("/w/a.ts")]]);
  assert.deepEqual(r.state(atMini).refs, { source: HERE, items: [path("/w/a.ts")] });
});

// The panel's composer

test("a new thread's message is addressed to the panel's bot, and an earlier label is replaced", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(mini);
  await turn();
  assert.equal(c.get().label, mini);
  assert.equal(r.state(PANEL).label, mini, "main's draft holds it, for a held message");
  c.address(studio);
  await turn();
  assert.equal(c.get().label, studio);
  assert.equal(r.state(PANEL).label, studio);
  c.address(id(GONE));
  await turn();
  assert.equal(c.get().label, studio, "a removed bot is no one to ask");
});

test("a removed bot is not addressed", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(id(GONE));
  await turn();
  assert.equal(c.get().label, undefined);
  assert.equal(r.state(PANEL).label, undefined);
});

test("the channel's composer and a thread's are not addressed", async () => {
  const r = rig();
  for (const place of [CHANNEL, THREAD]) {
    const c = await r.of(place);
    c.address(mini);
    await turn();
    assert.equal(c.get().label, undefined);
  }
});

test("the text typed before the address is heard is kept with the label", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.edit({ read: () => shows({ text: "Review" }) });
  c.address(mini);
  r.frame();
  await turn();
  assert.deepEqual([r.state(PANEL).text, r.state(PANEL).label], ["Review", mini]);
});

test("a message with ticks is a prompt to the panel's bot with the files line, and the chips go with the text", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(mini);
  r.type(c, "Review these", mini);
  await r.tick(c, path("/work/my project/README.md"));
  await r.tick(c, path("/work/café/cli.js"));
  await r.send(c);
  assert.deepEqual(r.calls[0]?.message, {
    is: "prompt",
    channel: CHANNEL_ID,
    bot: mini,
    text: "Review these\n\nFiles: /work/my project/README.md, /work/café/cli.js",
    files: [],
  });
  assert.deepEqual(refsOf(c), []);
  assert.equal(c.get().text, "");
});

test("items alone are a message", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(mini);
  await r.send(c);
  assert.equal(r.calls.length, 0, "nothing typed and nothing ticked");
  await r.tick(c, path("/w/a.ts"));
  await r.send(c);
  assert.equal(r.calls[0]?.message.text, "Files: /w/a.ts");
});

test("an image goes in the list beside the text, and the lines come after the text", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(mini);
  attach(r, PANEL, "a.png", true);
  await turn();
  c.edit({ read: () => shows({ text: "see", label: mini }) });
  r.frame();
  await r.tick(c, path("/w/a.ts"));
  await r.send(c);
  const message = r.calls[0]?.message as Extract<Written, { is: "prompt" }>;
  assert.equal(message.text, "see\n\nFiles: /w/a.ts");
  assert.deepEqual(message.images, [{ name: "a.png" }]);
});

test("a message too long with its lines is not sent and keeps its items", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(mini);
  await r.tick(c, path(`/w/${"a".repeat(MAX_CONTENT)}`));
  await r.send(c);
  assert.equal(r.calls.length, 0);
  assert.equal(c.get().notice?.text, "This message is too long to send.");
  assert.equal(refsOf(c).length, 1);
});

test("a command takes no ticked items: nothing is sent and the text and the chips stay", async () => {
  for (const place of [PANEL, THREAD]) {
    for (const tick of ITEMS) {
      // The bot strips the blanks of `PY_SPACE` before it looks for a word or a `!`, so a command behind a blank is one.
      for (const command of [
        "/stop",
        "!ls",
        " !ls",
        " /stop",
        "\u3000!ls",
        "\n/stop",
        // `/bind` is the channel's own, but a command with items is refused before it is asked.
        "/bind x",
        "/bind",
      ]) {
        const r = rig();
        const c = await r.of(place);
        c.address(mini);
        r.type(c, command, place === PANEL ? mini : undefined);
        await r.tick(c, tick);
        await r.send(c);
        assert.equal(r.calls.length, 0, command);
        assert.equal(
          c.get().notice?.text,
          "A command takes no ticked items. Untick them to send it.",
        );
        assert.deepEqual(refsOf(c), [tick]);
        assert.equal(c.get().text, command);
      }
    }
  }
});

test("a text that starts with `/ ` or holds a command after its first line is a prompt and takes its items", async () => {
  for (const text of ["/ not a word", "see /stop", "a\n!ls"]) {
    const r = rig();
    const c = await r.of(PANEL);
    c.address(mini);
    r.type(c, text, mini);
    await r.tick(c, path("/w/a.ts"));
    await r.send(c);
    assert.equal(r.calls[0]?.message.text, `${text}\n\nFiles: /w/a.ts`, text);
  }
});

test("a command with no ticks is sent as typed", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(mini);
  r.type(c, "/stop", mini);
  await r.send(c);
  assert.equal(r.calls[0]?.message.text, "/stop");
});

test("a failed send gives back the text with its lines, also after the panel addressed the composer again", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(mini);
  r.type(c, "Review", mini);
  await r.tick(c, path("/w/a.ts"));
  await r.send(c);
  c.address(mini);
  await turn();
  r.calls[0]?.answer({ is: "ended" } as Sent);
  await turn();
  assert.equal(c.get().text, "Review\n\nFiles: /w/a.ts");
  assert.equal(c.get().label, mini);
});

test("a failed send does not write over what was typed meanwhile", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(mini);
  r.type(c, "Review", mini);
  await r.send(c);
  c.address(mini);
  await turn();
  r.type(c, "another thing");
  r.calls[0]?.answer({ is: "ended" } as Sent);
  await turn();
  assert.equal(c.get().text, "another thing");
});

test("a send the store refuses gives the text back to the panel, which was addressed again meanwhile", async () => {
  const r = rig();
  const c = await r.of(THREAD_PANEL);
  c.address(mini);
  r.type(c, "Review", mini);
  await r.tick(c, path("/w/a.ts"));
  // The view addresses the composer as soon as the send empties its label.
  const unwatch = c.subscribe(() => {
    if (c.get().sending && c.get().label === undefined) c.address(mini);
  });
  (r.drafts as { send: unknown }).send = () => ({ is: "refused", line: "No." });
  await r.send(c);
  unwatch();
  assert.equal(c.get().notice?.text, "No.");
  assert.equal(c.get().text, "Review");
  assert.deepEqual(refsOf(c), [path("/w/a.ts")]);
});

test("a channel's refused send does not write over the same bot named again: only a panel's own label is no later choice", async () => {
  const r = rig();
  const c = await r.of(CHANNEL);
  r.type(c, "/review", mini);
  // The owner names the bot again while the send is in flight, and main has it before the answer.
  let named = false;
  const unwatch = c.subscribe(() => {
    if (named || !c.get().sending || c.get().label !== undefined) return;
    named = true;
    r.type(c, "", mini);
    c.flush();
  });
  (r.drafts as { send: unknown }).send = () => ({ is: "refused", line: "No." });
  await r.send(c);
  unwatch();
  assert.equal(named, true);
  assert.equal(c.get().text, "");
});

test("a first mention from the panel is held, with its lines", async () => {
  const r = rig();
  r.world.channels = undefined; // a channel that takes its windows
  r.world.reading = withProfile(r.world.reading, MINI, { name: "mini", folders: [], root: "/srv" });
  const c = await r.of(PANEL);
  c.address(mini);
  await r.tick(c, path("/w/a.ts"));
  // Typed and sent before the next frame: the held message is what was typed.
  c.edit({ read: () => shows({ text: "Review", label: mini }) });
  await r.send(c);
  assert.deepEqual(r.asked, [{ place: PANEL, bot: mini }]);
  assert.equal(r.state(PANEL).held, true, "main holds the message");
  assert.equal(r.state(PANEL).refs, undefined, "the items went with it");
  assert.equal(r.calls.length, 0);
  r.drafts.sendHeld(MAIN, PANEL);
  await turn();
  assert.equal(r.calls[0]?.message.text, "Review\n\nFiles: /w/a.ts");
});

test("an item ticked while a message is held keeps the composer's window open when it goes", async () => {
  const r = rig();
  r.drafts.tick(MAIN, { place: PANEL, source: HERE, item: path("/w/a.ts"), on: true });
  r.drafts.address(MAIN, { place: PANEL, label: mini });
  assert.equal(r.drafts.hold(PANEL, mini), true);
  r.drafts.tick(MAIN, { place: PANEL, source: HERE, item: path("/w/b.ts"), on: true });
  r.drafts.sendHeld(MAIN, PANEL);
  assert.deepEqual(r.closed, []);
});

test("a send addresses the panel's composer again, so a later first mention is held without its view", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(mini);
  await r.tick(c, path("/w/a.ts"));
  await r.send(c);
  assert.equal(r.calls.length, 1, "the bot was ready");
  r.world.channels = undefined; // a channel that takes its windows
  r.world.reading = withProfile(r.world.reading, MINI, { name: "mini", folders: [], root: "/srv" });
  await r.tick(c, path("/w/b.ts"));
  await r.send(c);
  assert.equal(r.state(PANEL).held, true);
});

test("a first mention of ticks alone is held: the label the panel addressed is in main, and a message put back brings its lines", async () => {
  const r = rig();
  r.world.channels = undefined; // a channel that takes its windows
  r.world.reading = withProfile(r.world.reading, MINI, { name: "mini", folders: [], root: "/srv" });
  const c = await r.of(PANEL);
  c.address(mini);
  await r.tick(c, path("/w/a.ts"));
  await r.send(c);
  assert.equal(r.state(PANEL).held, true);
  r.drafts.putBack(PANEL);
  await turn();
  assert.equal(c.get().text, "Files: /w/a.ts");
  assert.equal(c.get().label, mini);
  assert.deepEqual(refsOf(c), []);
});

test("a window's composer of the panel, which no view addresses, sends to the label its draft holds", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  r.type(c, "Review", mini);
  await r.send(c);
  assert.equal((r.calls[0]?.message as { bot?: string } | undefined)?.bot, mini);
});

test("a panel composer never addressed and with no label sends nothing", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  r.type(c, "Review");
  await r.send(c);
  assert.equal(r.calls.length, 0);
  assert.equal(c.get().notice?.text, "There is no bot to send to from this list.");
});

test("the placeholder asks for a request about the selected items", async () => {
  const r = rig();
  const c = await r.of(THREAD);
  assert.match(placeholderOf(THREAD, c.get(), r.world), /^Reply/);
  await r.tick(c, path("/w/a.ts"));
  assert.equal(
    placeholderOf(THREAD, c.get(), r.world),
    "Write your request about the selected items",
  );
});

test("a panel's draft is not the channel's nor another bot's panel's", async () => {
  const r = rig();
  assert.notEqual(r.composers.of(CHANNEL), r.composers.of(PANEL));
  assert.equal(r.composers.of(PANEL), r.composers.of(PANEL));
  assert.notEqual(
    r.composers.of({ ...PANEL, bot: mini }),
    r.composers.of({ ...PANEL, bot: studio }),
  );
});

test("a drop takes the items with the draft", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  await r.tick(c, path("/w/a.ts"));
  r.drafts.forgetChannel(CHANNEL_ID);
  assert.deepEqual(refsOf(c), []);
  assert.equal(r.state(PANEL).refs, undefined);
});

// Whose pending rows each composer draws

// What the page wrote against what the store holds

/** A panel composer addressed to mini's `/w`, with `a.ts` ticked and heard, whose events come late. */
async function lateRig() {
  const r = rig({ late: true });
  const c = await r.of(PANEL);
  c.address(mini);
  await turn();
  await r.tick(c, path("/w/a.ts"));
  await turn();
  assert.deepEqual(refsOf(c), [path("/w/a.ts")]);
  return { r, c };
}

test("an item ticked just before Return, not yet heard, goes with the message", async () => {
  const { r, c } = await lateRig();
  r.type(c, "Review", mini);
  c.tick(HERE, path("/w/b.ts"), true);
  await r.send(c);
  assert.deepEqual(
    r.calls.map((call) => call.message.text),
    ["Review\n\nFiles: /w/a.ts, /w/b.ts"],
  );
  assert.equal(r.state(PANEL).refs, undefined);
});

test("an item unticked just before Return, not yet heard, is not sent", async () => {
  const { r, c } = await lateRig();
  r.type(c, "Review", mini);
  c.tick(HERE, path("/w/a.ts"), false);
  await r.send(c);
  assert.deepEqual(
    r.calls.map((call) => call.message.text),
    ["Review"],
  );
});

test("the store answers stale when the items the page wrote are not the draft's, and sends nothing", () => {
  const r = rig();
  const a = path("/w/a.ts");
  const b = path("/w/b.ts");
  for (const item of [a, b]) r.drafts.tick(MAIN, { place: PANEL, source: HERE, item, on: true });
  const { generation } = r.state(PANEL);
  const message = { is: "prompt" as const, channel: CHANNEL_ID, bot: mini, text: "Review" };
  const send = (refs?: TickedItem[]) =>
    r.drafts.send(MAIN, {
      place: PANEL,
      generation,
      message,
      files: [],
      ...(refs && { refs }),
    });
  // None, one missing, one too many, another order, another item.
  for (const refs of [undefined, [a], [a, b, path("/w/c")], [b, a], [a, path("/w/c")]])
    assert.deepEqual(send(refs), { is: "stale", generation }, `${JSON.stringify(refs)}`);
  assert.equal(r.calls.length, 0);
  assert.deepEqual(r.state(PANEL).refs?.items, [a, b]);
  assert.equal(send([a, b]).is, "sent");
});

test("the store refuses a command with ticked items, as the page does, and keeps the draft", () => {
  for (const text of ["!ls", " !ls", "/stop", " /stop", "\u3000/stop", "\uFFFC!ls"]) {
    const r = rig();
    const a = path("/w/a.ts");
    r.drafts.tick(MAIN, { place: PANEL, source: HERE, item: a, on: true });
    const { generation } = r.state(PANEL);
    r.drafts.set(MAIN, { place: PANEL, generation, text, label: mini });
    const answer = r.drafts.send(MAIN, {
      place: PANEL,
      generation,
      // What a page that did not check would send: the command with the items' lines in it.
      message: {
        is: "prompt",
        channel: CHANNEL_ID,
        bot: mini,
        text: composedWith(text.replaceAll("\uFFFC", ""), [a]),
      },
      files: [],
      refs: [a],
    });
    assert.equal(answer.is, "refused", JSON.stringify(text));
    assert.equal(r.calls.length, 0, JSON.stringify(text));
    assert.equal(r.state(PANEL).text, text);
    assert.deepEqual(r.state(PANEL).refs?.items, [a]);
  }
});

test("the store answers stale for items written on a draft that holds none", () => {
  const r = rig();
  const { generation } = r.state(PANEL);
  const answer = r.drafts.send(MAIN, {
    place: PANEL,
    generation,
    message: { is: "prompt", channel: CHANNEL_ID, bot: mini, text: "Review" },
    files: [],
    refs: [path("/w/a.ts")],
  });
  assert.deepEqual(answer, { is: "stale", generation });
  assert.equal(r.calls.length, 0);
});

test("another window's tick between the page's read and its send leaves the text and the new chips, and sends nothing", async () => {
  const r = rig();
  const c = await r.of(THREAD_PANEL);
  c.address(mini);
  await turn();
  await r.tick(c, path("/w/a.ts"));
  // Typed and not yet set: the frame has not run.
  c.edit({ read: () => shows({ text: "Review", label: mini }) });
  const draft = r.host.draft;
  let other = false;
  r.host.draft = async (arg) => {
    const heard = await draft(arg);
    if (!other) {
      other = true;
      r.drafts.tick(MAIN, { place: THREAD_PANEL, source: HERE, item: path("/w/b.ts"), on: true });
    }
    return heard;
  };
  await r.send(c);
  assert.equal(r.calls.length, 0);
  assert.equal(c.get().text, "Review");
  assert.deepEqual(refsOf(c), [path("/w/a.ts"), path("/w/b.ts")]);
  // The next press sends what the field shows.
  await r.send(c);
  assert.deepEqual(
    r.calls.map((call) => call.message.text),
    ["Review\n\nFiles: /w/a.ts, /w/b.ts"],
  );
});

test("a panel's send whose draft cannot be read sends nothing, says so and keeps the text", async () => {
  const r = rig();
  const c = await r.of(PANEL);
  c.address(mini);
  await turn();
  r.type(c, "Review", mini);
  r.host.draft = () => Promise.reject(new Error("gone"));
  await r.send(c);
  assert.equal(r.calls.length, 0);
  assert.equal(c.get().text, "Review");
  assert.equal(c.get().notice?.text, SENT_THREW);
  assert.equal(c.get().sending, false);
});

const NAME_A = hexOf(0xa1, 16);
const NAME_B = hexOf(0xb2, 16);
const listed = (name: string, text: string, over: Partial<OutboxItem> = {}) =>
  item(0, "waiting", JSON.stringify({ text }), { name, ...head("prompt"), to: mini, ...over });

/** A panel send of `text` that is still to answer. */
async function panelSend(r: ReturnType<typeof rig>, place: PlaceRef = PANEL, text = "Review") {
  const panel = await r.of(place);
  panel.address(mini);
  r.type(panel, text, mini);
  await r.send(panel);
  return panel;
}

test("the panel's message is not drawn by the channel's composer, before and after its call answers", async () => {
  const r = rig();
  const channel = await r.of(CHANNEL);
  const panel = await panelSend(r);
  r.outbox([listed(NAME_A, "Review")]);
  assert.equal(r.rows(channel).length, 0, "while the panel's call is in flight");
  r.calls[0]?.answer({ is: "queued", name: NAME_A });
  await turn();
  assert.equal(r.rows(channel).length, 0);
  assert.deepEqual(
    r.rows(panel).map((row) => row.status),
    [{ is: "sending" }],
  );
});

test("a composer made after the panel's send leaves its message to the panel", async () => {
  const r = rig();
  await panelSend(r);
  r.calls[0]?.answer({ is: "queued", name: NAME_A });
  await turn();
  r.outbox([listed(NAME_A, "Review")]);
  const channel = await r.of(CHANNEL);
  assert.equal(r.rows(channel).length, 0);
});

test("a refused panel message dismissed in the panel shows in no composer", async () => {
  const r = rig();
  const panel = await panelSend(r);
  r.calls[0]?.answer({ is: "queued", name: NAME_A });
  await turn();
  const refused = listed(NAME_A, "Review", { state: "refused" });
  r.outbox([refused], [refused]);
  const [row] = r.rows(panel);
  assert.equal(row?.status.is, "not-delivered");
  assert.ok(row?.dismiss);
  panel.dismiss(row.dismiss);
  await turn();
  assert.deepEqual(r.rows(panel), []);
  const channel = await r.of(CHANNEL);
  assert.deepEqual(r.rows(channel), [], "the item the link still lists is not the channel's");
});

test("the channel's own message with the same text stays in the channel while the panel's call is in flight", async () => {
  const r = rig();
  const channel = await r.of(CHANNEL);
  r.type(channel, "continue", mini);
  await r.send(channel);
  r.calls[0]?.answer({ is: "queued", name: NAME_A });
  await turn();
  r.outbox([listed(NAME_A, "continue")]);
  assert.equal(r.rows(channel).length, 1);
  const panel = await panelSend(r, PANEL, "continue");
  r.outbox([listed(NAME_A, "continue"), listed(NAME_B, "continue")]);
  assert.equal(r.rows(channel).length, 1, "during the panel's call");
  r.calls[1]?.answer({ is: "queued", name: NAME_B });
  await turn();
  assert.equal(r.rows(channel).length, 1);
  assert.equal(r.rows(panel).length, 1);
  const refused = listed(NAME_A, "continue", { state: "refused" });
  r.outbox([refused, listed(NAME_B, "continue")], [refused]);
  assert.deepEqual(
    r.rows(channel).map((row) => row.status.is),
    ["not-delivered"],
  );
  assert.deepEqual(
    r.rows(panel).map((row) => row.status.is),
    ["sending"],
  );
});

test("the pairing's end forgets what the panels queued", async () => {
  const r = rig();
  await panelSend(r);
  r.calls[0]?.answer({ is: "queued", name: NAME_A });
  await turn();
  r.composers.drop();
  r.outbox([listed(NAME_A, "Review")]);
  const channel = r.composers.of(CHANNEL);
  assert.equal(r.rows(channel).length, 1);
});
