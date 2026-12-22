/**
 * The page's side of a place's draft (plan 5.3, 5.4, 5.5, 5.6, 5.8): what it asks the main process and in which order, the one
 * send at a time, the answers (`sent`, `stale`, `refused`) and the order of writes (`composer:set` and its `kept: false`), the
 * pending rows' dismiss and settle, and the words of the daemon (`Stop`, the session words) with the failed row of one that did
 * not go. A fake host with scripted answers; the frame is the test's.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { placeKey } from "../../../app/composer-rules.ts";
import type {
  ChannelsState,
  DevicesState,
  DraftState,
  HostApi,
  PlaceRef,
  Results,
} from "../../../app/host-interface.ts";
import { SENT_THREW } from "../../../app/pages/composer/model/failure.ts";
import { createComposers } from "../../../app/pages/composer/view/composers.ts";
import type { Controller } from "../../../app/pages/composer/view/controller.ts";
import type { ReadingState } from "../../../app/pages/shared/reading/reading.ts";
import {
  CHANNEL_ID,
  CHANNEL_PLACE,
  conversation,
  devices,
  id,
  item,
  MINE,
  MINI,
  STUDIO,
  threadPlace,
} from "./rig.ts";
import { withBound, withProfile } from "./world.ts";

const state = (over: Partial<DraftState> = {}): DraftState => ({
  text: "",
  markers: [],
  files: [],
  generation: 1,
  entries: [],
  window: false,
  ...over,
});

/** A promise settled from outside, to hold a call of the fake host in flight. */
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

type Answer<T> = T | Promise<T> | (() => T | Promise<T>);
const give = async <T>(answer: Answer<T>): Promise<T> =>
  typeof answer === "function" ? (answer as () => T | Promise<T>)() : answer;

interface Rig {
  // biome-ignore lint/suspicious/noExplicitAny: the host's arguments are read by name in each test, whatever the method
  calls: { method: string; argument: any }[];
  answers: {
    draft: Answer<DraftState>;
    setDraft: Answer<Results["composer:set"]>;
    sendDraft: Answer<Results["composer:send"]>;
    send: Answer<Results["channels:send"]>;
    askSetup: Answer<Results["composer:setup"]>;
    askStart: Answer<Results["composer:start"]>;
    versionsBanner: Answer<Results["versions:banner"]>;
    removeFile: Answer<boolean>;
    settled: Answer<undefined>;
    showEmoji: Answer<undefined>;
  };
  world: { reading: ReadingState; devices: DevicesState | undefined; channels?: ChannelsState };
  frames: (() => void)[];
  /** Runs the frames that are waiting. */
  frame(): void;
  changed(place: object, next: DraftState): void;
  linkChanged(): void;
  composers: ReturnType<typeof createComposers>;
  at(place?: PlaceRef): Controller;
  of(place?: PlaceRef): Promise<Controller>;
  // biome-ignore lint/suspicious/noExplicitAny: as `calls`
  called(method: string): any[];
}

function rig(options: { settings?: boolean } = {}): Rig {
  const calls: Rig["calls"] = [];
  const answers: Rig["answers"] = {
    draft: state(),
    setDraft: { kept: true, generation: 1 },
    sendDraft: { is: "sent", entry: "e1", generation: 2 },
    send: { is: "queued", name: "ab".repeat(16) },
    askSetup: { is: "opened" },
    askStart: { is: "opened" },
    versionsBanner: undefined,
    removeFile: true,
    settled: undefined,
    showEmoji: undefined,
  };
  const frames: (() => void)[] = [];
  const heard = new Set<(heard: { place: object; state: DraftState }) => void>();
  const linked = new Set<() => void>();
  // The channel is faulted: it takes no message window, so a labelled message goes as a send, which is what these tests are about (the window has its own).
  const world: Rig["world"] = {
    reading: conversation(),
    devices: devices(),
    channels: { outboxes: {}, undelivered: {}, faulted: [CHANNEL_ID], unreadable: [] },
  };
  const record =
    <A, R>(method: keyof Rig["answers"]) =>
    async (argument?: A): Promise<R> => {
      calls.push({ method, argument });
      return (await give(answers[method])) as R;
    };
  const quiet = (method: string) => async (argument?: unknown) => {
    calls.push({ method, argument });
  };
  const host = {
    draft: record("draft"),
    setDraft: record("setDraft"),
    sendDraft: record("sendDraft"),
    send: record("send"),
    askSetup: record("askSetup"),
    askStart: record("askStart"),
    versionsBanner: record("versionsBanner"),
    removeFile: record("removeFile"),
    dismiss: quiet("dismiss"),
    settled: record("settled"),
    acknowledgeUndelivered: quiet("acknowledgeUndelivered"),
    showEmoji: record("showEmoji"),
    onComposerChanged: (listener: (heard: { place: object; state: DraftState }) => void) => {
      heard.add(listener);
      return () => void heard.delete(listener);
    },
  } as unknown as HostApi;
  const composers = createComposers({
    host,
    world: () => world,
    changes: (listener) => {
      linked.add(listener);
      return () => void linked.delete(listener);
    },
    frame: (run) => {
      frames.push(run);
      return () => void frames.splice(frames.indexOf(run), 1);
    },
    // The main window opens the channel's settings; the composer's window has no way to.
    ...(options.settings && {
      openSettings: (channel: string) =>
        void calls.push({ method: "openSettings", argument: channel }),
    }),
  });
  const made: Rig = {
    calls,
    answers,
    world,
    frames,
    frame: () => {
      for (const run of frames.splice(0)) run();
    },
    changed: (place, next) => {
      for (const listener of [...heard]) listener({ place, state: next });
    },
    linkChanged: () => {
      for (const listener of [...linked]) listener();
    },
    composers,
    // What `PlaceComposer`'s effect does once mounted: the controller's first read.
    at: (place = CHANNEL_PLACE) => {
      const controller = composers.of(place);
      void controller.load();
      return controller;
    },
    of: async (place = CHANNEL_PLACE) => {
      const controller = composers.of(place);
      void controller.load();
      await settle();
      return controller;
    },
    called: (method) => calls.filter((c) => c.method === method).map((c) => c.argument),
  };
  return made;
}

/** Lets the promises that are ready run. */
const settle = () => new Promise<void>((done) => setImmediate(done));

/** What the field announces for a draft: the thunk the controller reads in its frame, and whether the field is blank. */
const say = (text: string, label?: string) => ({
  read: () => ({ text, markers: [], ...(label && { label }) }),
  empty: text === "",
});

// MARK: the draft is loaded, and set once for each frame

test("a place's controller asks the draft once, takes its text, generation, entries and window state", async () => {
  const r = rig();
  r.answers.draft = state({ text: "kept", generation: 7, window: true, held: true });
  const controller = await r.of();
  assert.deepEqual(r.called("draft"), [{ place: CHANNEL_PLACE }]);
  assert.equal(r.composers.of(CHANNEL_PLACE), controller, "one controller for a place");
  const now = controller.get();
  assert.deepEqual(
    [now.loaded, now.text, now.generation, now.window, now.held],
    [true, "kept", 7, true, true],
  );
  assert.equal(r.called("draft").length, 1, "a second call for the place asks nothing again");
});

test("typing is set to the main process once for each frame, with the generation it was told", async () => {
  const r = rig();
  r.answers.draft = state({ generation: 4 });
  r.answers.setDraft = { kept: true, generation: 4 };
  const controller = await r.of();
  controller.edit(say("h"));
  controller.edit(say("he"));
  controller.edit(say("hel", id(MINI)));
  assert.equal(r.called("setDraft").length, 0, "nothing goes before the frame");
  r.frame();
  await settle();
  assert.deepEqual(r.called("setDraft"), [
    { place: CHANNEL_PLACE, generation: 4, text: "hel", label: id(MINI), markers: [] },
  ]);
  r.frame();
  await settle();
  assert.equal(r.called("setDraft").length, 1, "a kept text is not set again");
});

test("a pagehide, a blur and a hidden document flush the pending set at once, once", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("late"));
  controller.flush();
  controller.flush();
  await settle();
  assert.deepEqual(
    r.called("setDraft").map((c) => c.text),
    ["late"],
  );
  assert.equal(r.frames.length, 0, "the frame that was waiting is cancelled");
});

test("an edit before the draft is loaded is kept for the field to show, not set over the stored draft", async () => {
  const r = rig();
  r.answers.draft = later<DraftState>().promise;
  const controller = r.at();
  controller.edit(say("early"));
  r.frame();
  await settle();
  assert.equal(r.called("setDraft").length, 0);
});

test("a notice goes on the next edit and by its close button", async () => {
  const r = rig();
  const controller = await r.of();
  controller.notify("Pardner could not read this image.");
  controller.notify("Pardner could not read this image.");
  assert.deepEqual(controller.get().notice, {
    text: "Pardner could not read this image.",
    count: 2,
  });
  controller.edit(say("x"));
  assert.equal(controller.get().notice, undefined);
  controller.notify("again");
  controller.closeNotice();
  assert.equal(controller.get().notice, undefined);
});

// MARK: the order of writes

test("a text typed just after a send is set with the generation of the send and kept", async () => {
  const r = rig();
  r.answers.draft = state({ generation: 1 });
  const controller = await r.of();
  controller.edit(say("one", id(MINI)));
  const answer = later<Results["composer:send"]>();
  r.answers.sendDraft = () => answer.promise;
  const sending = controller.send();
  await settle();
  assert.equal(controller.get().text, "", "the page clears its copy at the call");
  controller.edit(say("two"));
  // The set goes while the send is in flight, with the generation the page knew; main answers it after the send, as it handled them.
  const set = later<Results["composer:set"]>();
  r.answers.setDraft = () => set.promise;
  r.frame();
  await settle();
  answer.resolve({ is: "sent", entry: "e1", generation: 2 });
  await sending;
  set.resolve({ kept: false, generation: 2 });
  r.answers.setDraft = { kept: true, generation: 2 };
  await settle();
  const sets = r.called("setDraft");
  assert.equal(sets.length, 2);
  assert.deepEqual(
    sets.map((s) => [s.generation, s.text]),
    [
      [1, "two"],
      [2, "two"],
    ],
    "sent again with the generation of the send",
  );
  assert.equal(controller.get().text, "two");
  assert.equal(
    r.called("draft").length,
    1,
    "the answer came after the send: the page already holds its generation",
  );
});

test("a text typed during a send whose frame comes after the answer is set once, with the generation of the send", async () => {
  const r = rig();
  r.answers.draft = state({ generation: 1 });
  const controller = await r.of();
  controller.edit(say("one", id(MINI)));
  const answer = later<Results["composer:send"]>();
  r.answers.sendDraft = () => answer.promise;
  const sending = controller.send();
  await settle();
  controller.edit(say("two"));
  answer.resolve({ is: "sent", entry: "e1", generation: 2 });
  await sending;
  r.frame();
  await settle();
  assert.deepEqual(
    r.called("setDraft").map((s) => [s.generation, s.text]),
    [[2, "two"]],
  );
});

// MARK: send

test("a press sends the plan with the generation the page saw and the draft's files, and clears the draft", async () => {
  const r = rig();
  r.answers.draft = state({
    generation: 3,
    files: [{ id: "f1", name: "a.pdf", type: "application/pdf", size: 5 }],
  });
  const controller = await r.of();
  controller.edit(say("hello", id(MINI)));
  await controller.send();
  assert.deepEqual(r.called("sendDraft"), [
    {
      place: CHANNEL_PLACE,
      generation: 3,
      message: { is: "prompt", channel: CHANNEL_ID, bot: id(MINI), text: "hello" },
      files: ["f1"],
    },
  ]);
  const now = controller.get();
  assert.deepEqual([now.text, now.label, now.generation, now.sending], ["", undefined, 2, false]);
  assert.equal(r.frames.length, 0, "no frame is left to refill the draft");
});

test("a press, a held Return and a double click send one message; the next press, after the answer, sends the next", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello"));
  const answer = later<Results["composer:send"]>();
  r.answers.sendDraft = () => answer.promise;
  const first = controller.send();
  void controller.send();
  void controller.send({ repeat: true });
  await settle();
  assert.equal(r.called("sendDraft").length, 1);
  assert.equal(controller.get().sending, true);
  answer.resolve({ is: "sent", entry: "e1", generation: 2 });
  await first;
  assert.equal(controller.get().sending, false);
  r.answers.sendDraft = { is: "sent", entry: "e2", generation: 3 };
  controller.edit(say("again"));
  await controller.send();
  assert.equal(r.called("sendDraft").length, 2);
});

test("a held Return of a key that repeats sends nothing even with the gate free", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello"));
  await controller.send({ repeat: true });
  assert.equal(r.called("sendDraft").length, 0);
  assert.equal(controller.get().sending, false);
});

test("a draft with nothing to send, or refused by the checks, sends nothing and frees the gate (U2 C-b)", async () => {
  const r = rig();
  const controller = await r.of();
  await controller.send();
  assert.equal(r.called("sendDraft").length, 0, "empty");
  assert.equal(controller.get().notice, undefined, "and says nothing");
  controller.edit(say("/status"));
  await controller.send();
  assert.equal(r.called("sendDraft").length, 0);
  assert.match(controller.get().notice?.text ?? "", /^Mention a bot to send it a command\./);
  assert.equal(controller.get().sending, false, "the gate is free again");
  controller.edit(say("hello"));
  await controller.send();
  assert.equal(r.called("sendDraft").length, 1);
});

test("a message sent to a bot asks main for the notice of its first message, and shows it after the send", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello", id(MINI)));
  r.answers.versionsBanner = "This bot runs pardner 0.17.0, and 0.18.0 is out.";
  await controller.send();
  await settle();
  assert.deepEqual(r.called("versionsBanner"), [{ bot: id(MINI) }]);
  assert.equal(r.called("sendDraft").length, 1, "the send was not held for it");
  assert.equal(controller.get().notice?.text, "This bot runs pardner 0.17.0, and 0.18.0 is out.");
});

test("no notice, a notice that cannot be asked, and a message that went nowhere leave the send as it is", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello", id(MINI)));
  await controller.send();
  await settle();
  assert.equal(controller.get().notice, undefined, "main had none");
  r.answers.versionsBanner = () => {
    throw new Error("host gone");
  };
  controller.edit(say("again", id(MINI)));
  await controller.send();
  await settle();
  assert.equal(controller.get().notice, undefined, "a failed ask says nothing");
  assert.equal(r.called("sendDraft").length, 2);
  // A refused send is not a first message: main is not asked, and the notice stays for the one that goes.
  r.answers.versionsBanner = "notice";
  r.answers.sendDraft = { is: "refused", line: "This message cannot be sent." };
  controller.edit(say("third", id(MINI)));
  await controller.send();
  await settle();
  assert.equal(r.called("versionsBanner").length, 2);
  assert.equal(controller.get().notice?.text, "This message cannot be sent.");
});

test("the stale answer takes main's draft, says nothing and frees the gate", async () => {
  const r = rig();
  r.answers.draft = state({ generation: 1, text: "hello" });
  const controller = await r.of();
  controller.edit(say("hello"));
  r.answers.sendDraft = { is: "stale", generation: 4 };
  r.answers.draft = state({ generation: 4, text: "" });
  await controller.send();
  const now = controller.get();
  assert.deepEqual([now.text, now.generation, now.sending, now.notice], ["", 4, false, undefined]);
});

test("a refused send keeps the text, says why, and frees the gate", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello", id(MINI)));
  r.answers.sendDraft = { is: "refused", line: "This message cannot be sent." };
  await controller.send();
  const now = controller.get();
  assert.deepEqual([now.text, now.label, now.sending], ["hello", id(MINI), false]);
  assert.equal(now.notice?.text, "This message cannot be sent.");
});

test("a call that throws gives the text back and its words, and frees the gate", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello"));
  r.answers.sendDraft = () => {
    throw new Error("host gone");
  };
  await controller.send();
  const now = controller.get();
  assert.deepEqual([now.text, now.sending], ["hello", false]);
  assert.equal(now.notice?.text, SENT_THREW);
});

test("a first mention of a bot not set up asks for its window and sends nothing; the answer's words are the notice", async () => {
  const r = rig();
  r.world.channels = undefined; // a channel that takes its windows
  r.world.reading = withProfile(conversation(), MINI, {
    name: "mini",
    root: "/srv/code",
    folders: ["demo"],
  });
  const controller = await r.of();
  controller.edit(say("fix it", id(MINI)));
  await controller.send();
  assert.deepEqual(r.called("askSetup"), [{ place: CHANNEL_PLACE, bot: id(MINI) }]);
  assert.equal(r.called("sendDraft").length, 0);
  assert.equal(controller.get().notice, undefined, "opened: no words");
  assert.equal(controller.get().text, "fix it", "the text stays until the main process holds it");
  r.answers.askSetup = { is: "busy" };
  await controller.send();
  assert.match(controller.get().notice?.text ?? "", /^Close the open window to set up /);
  r.answers.askSetup = { is: "setting-up" };
  await controller.send();
  assert.match(controller.get().notice?.text ?? "", / is being set up in this channel\.$/);
});

test("where the channel takes no set-up window (not read, or faulted) nothing is asked and nothing is sent", async () => {
  const r = rig();
  r.world.reading = withProfile(conversation(), MINI, {
    name: "mini",
    root: "/srv",
    folders: ["demo"],
  });
  r.world.channels = { outboxes: {}, undelivered: {}, faulted: [CHANNEL_ID], unreadable: [] };
  const controller = await r.of();
  controller.edit(say("fix it", id(MINI)));
  await controller.send();
  assert.equal(r.called("askSetup").length, 0);
  assert.equal(r.called("sendDraft").length, 0);
  assert.equal(controller.get().sending, false);
});

test("a bot set up gets the message window, and nothing is sent: the answer's words are the notice", async () => {
  const r = rig();
  r.world.channels = undefined;
  r.world.reading = withBound(
    withProfile(conversation(), MINI, { name: "mini", root: "/srv/code" }),
    MINI,
  );
  const controller = await r.of();
  controller.edit(say("fix it", id(MINI)));
  await controller.send();
  assert.equal(r.called("askSetup").length, 0);
  assert.equal(r.called("sendDraft").length, 0);
  assert.deepEqual(r.called("askStart"), [{ place: CHANNEL_PLACE, bot: id(MINI) }]);
  assert.equal(controller.get().notice, undefined, "opened: no words");
  assert.equal(controller.get().text, "fix it", "the text stays until the window's Send");
  assert.equal(controller.get().sending, false);
  r.answers.askStart = { is: "starting" };
  await controller.send();
  assert.equal(controller.get().notice, undefined, "the open window is raised: nothing is said");
  assert.equal(r.called("askStart").length, 2);
  assert.equal(r.called("sendDraft").length, 0);
});

test("the draft is flushed to main before the message window is asked for", async () => {
  const r = rig();
  r.world.channels = undefined;
  const controller = await r.of();
  controller.edit(say("fix it", id(MINI)));
  await controller.send();
  const order = r.calls.map((c) => c.method).filter((m) => m === "setDraft" || m === "askStart");
  assert.deepEqual(order, ["setDraft", "askStart"]);
  assert.equal(r.called("setDraft").at(-1)?.text, "fix it");
  assert.equal(r.called("setDraft").at(-1)?.label, id(MINI));
});

test("a word or a shell command to a bot set up and a text with no mention open no window", async () => {
  const r = rig();
  r.world.channels = undefined;
  const controller = await r.of();
  for (const text of ["/model opus", "!ls", " /status", "\n!ls"]) {
    controller.edit(say(text, id(MINI)));
    await controller.send();
  }
  controller.edit(say("hello people"));
  await controller.send();
  assert.equal(r.called("askStart").length, 0);
  assert.equal(r.called("sendDraft").length, 5);
});

test("a `/` that is no word, and any message with a file, open the message window, as the bot reads them as prompts", async () => {
  const r = rig();
  r.world.channels = undefined;
  r.answers.draft = state({ files: [{ id: "f1", name: "a.txt", type: "text/plain", size: 5 }] });
  const controller = await r.of();
  for (const text of ["/", "/ model opus", "/model opus", "!ls", "!"]) {
    controller.edit(say(text, id(MINI)));
    await controller.send();
  }
  // The text alone: `/` and `/ model opus` are prompts; the rest, with the file, are prompts as well.
  assert.equal(r.called("askStart").length, 5);
  assert.equal(r.called("sendDraft").length, 0);
});

test("a bare /bind to a bot not set up opens the channel's settings: no set-up window, nothing sent or held, the draft cleared", async () => {
  const r = rig({ settings: true });
  r.world.reading = withProfile(conversation(), MINI, {
    name: "mini",
    root: "/srv/code",
    folders: ["demo"],
  });
  const controller = await r.of();
  controller.edit(say("/bind", id(MINI)));
  await controller.send();
  assert.deepEqual(r.called("openSettings"), [CHANNEL_ID]);
  assert.equal(r.called("askSetup").length, 0, "no first set-up window");
  assert.equal(r.called("sendDraft").length, 0);
  const now = controller.get();
  assert.deepEqual(
    [now.text, now.label, now.notice, now.sending],
    ["", undefined, undefined, false],
  );
  r.frame();
  await settle();
  assert.equal(r.called("setDraft").at(-1)?.text, "", "main's copy of the draft is emptied too");
  assert.equal(r.called("setDraft").at(-1)?.label, undefined);
});

test("a bare /bind to a bot that is set up opens the channel's settings and sends nothing, as often as it is typed", async () => {
  const r = rig({ settings: true });
  r.world.reading = withBound(
    withProfile(conversation(), MINI, { name: "mini", root: "/srv/code" }),
    MINI,
  );
  const controller = await r.of();
  for (let again = 1; again <= 2; again++) {
    controller.edit(say("/bind", id(MINI)));
    await controller.send();
    assert.equal(r.called("openSettings").length, again);
  }
  assert.equal(r.called("sendDraft").length, 0);
  assert.equal(r.called("askSetup").length, 0);
});

test("a /bind with a folder is sent as before: to a bot set up it goes, to one not set up it asks for the set-up window", async () => {
  const r = rig({ settings: true });
  r.world.channels = undefined; // a channel that takes its windows
  r.world.reading = withBound(
    withProfile(conversation(), MINI, { name: "mini", root: "/srv/code", folders: ["demo"] }),
    MINI,
  );
  const controller = await r.of();
  controller.edit(say("/bind demo", id(MINI)));
  await controller.send();
  assert.equal(r.called("sendDraft").length, 1);
  assert.equal(r.called("openSettings").length, 0);
  const other = rig({ settings: true });
  other.world.channels = undefined;
  other.world.reading = withProfile(conversation(), MINI, {
    name: "mini",
    root: "/srv/code",
    folders: ["demo"],
  });
  const unset = await other.of();
  unset.edit(say("/bind demo", id(MINI)));
  await unset.send();
  assert.deepEqual(other.called("askSetup"), [{ place: CHANNEL_PLACE, bot: id(MINI) }]);
  assert.equal(other.called("openSettings").length, 0);
  assert.equal(other.called("sendDraft").length, 0);
});

test("the composer's own window cannot open the settings: a bare /bind shows where they are, sends nothing and keeps the text", async () => {
  const r = rig();
  r.world.reading = withBound(
    withProfile(conversation(), MINI, { name: "mini", root: "/srv/code", folders: ["demo"] }),
    MINI,
  );
  const controller = await r.of();
  controller.edit(say("/bind", id(MINI)));
  await controller.send();
  assert.equal(r.called("sendDraft").length, 0);
  assert.equal(r.called("askSetup").length, 0);
  const now = controller.get();
  assert.equal(now.notice?.text, "Open Channel Settings from the sidebar to choose a folder.");
  assert.deepEqual([now.text, now.label], ["/bind", id(MINI)]);
  controller.edit(say("/bind demo", id(MINI)));
  await controller.send();
  assert.equal(r.called("sendDraft").length, 1, "a folder is still sent");
});

test("a /bind in a session's thread shows the bot's sentence as a notice, sends nothing and keeps the text", async () => {
  for (const settings of [true, false]) {
    const r = rig({ settings });
    const controller = await r.of(threadPlace(MINE));
    for (const text of ["/bind", "/bind demo"]) {
      controller.edit(say(text));
      await controller.send();
      assert.equal(
        controller.get().notice?.text,
        "/bind works in the channel, not inside a thread.",
      );
      assert.equal(controller.get().text, text);
    }
    assert.equal(r.called("sendDraft").length, 0);
    assert.equal(r.called("openSettings").length, 0);
  }
});

// MARK: rows: dismiss and settle

test("dismissing a failed entry tells the store; a refused item is acknowledged and hidden at once", async () => {
  const r = rig();
  const controller = await r.of(threadPlace(MINE));
  controller.dismiss({ entry: "e4" });
  assert.deepEqual(r.called("dismiss"), [{ place: threadPlace(MINE), entry: "e4" }]);
  controller.dismiss({ acknowledge: "n1" });
  assert.deepEqual(r.called("acknowledgeUndelivered"), [{ channel: CHANNEL_ID, names: ["n1"] }]);
  assert.deepEqual([...controller.get().dismissed], ["n1"]);
});

test("the entries the rows no longer need are settled once", async () => {
  const r = rig();
  const controller = await r.of();
  controller.settle(["e1", "e2"]);
  controller.settle(["e1", "e2"]);
  controller.settle(["e1", "e2", "e3"]);
  assert.deepEqual(r.called("settled"), [
    { place: CHANNEL_PLACE, entries: ["e1", "e2"] },
    { place: CHANNEL_PLACE, entries: ["e3"] },
  ]);
  controller.settle([]);
  assert.equal(r.called("settled").length, 2, "nothing to settle asks nothing");
});

test("the names an outbox listing held are noted as seen, whoever listed them", async () => {
  const r = rig();
  const controller = await r.of();
  r.world.channels = {
    outboxes: { [CHANNEL_ID]: [item(7, "waiting", '{"markdown":"x"}')] },
    undelivered: {},
    faulted: [],
    unreadable: [],
  };
  r.linkChanged();
  assert.deepEqual([...controller.get().seen], [item(7, "waiting", "").name]);
  const before = controller.get();
  r.linkChanged();
  assert.equal(controller.get(), before, "nothing new, the same snapshot");
});

test("a chip removed asks the store and goes from the draft's files", async () => {
  const r = rig();
  r.answers.draft = state({
    files: [
      { id: "f1", name: "a.png", type: "image/png", size: 5 },
      { id: "f2", name: "b.png", type: "image/png", size: 5 },
    ],
  });
  const controller = await r.of();
  await controller.removeFile("f1");
  assert.deepEqual(r.called("removeFile"), [{ place: CHANNEL_PLACE, file: "f1" }]);
  assert.deepEqual(
    controller.get().files.map((file) => file.id),
    ["f2"],
  );
});

// MARK: the words of the daemon

const OWN_THREAD = threadPlace(MINE);

test("Stop sends /stop to the thread's bot once for a press, and a held key sends nothing", async () => {
  const r = rig();
  await r.of(OWN_THREAD);
  assert.equal(r.composers.stop.can(CHANNEL_ID, MINE), true);
  await r.composers.stop.press(CHANNEL_ID, MINE);
  await r.composers.stop.press(CHANNEL_ID, MINE, { repeat: true });
  const sent = r.called("send");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].message.text, "/stop");
  assert.equal(sent[0].message.control, true);
  assert.equal(sent[0].message.bot, id(MINI));
});

test("Stop is off where the composer cannot command: a removed bot, a thread of people, a list not read", async () => {
  const r = rig();
  assert.equal(r.composers.stop.can(CHANNEL_ID, "9".repeat(96)), false, "no such thread");
  r.world.devices = undefined;
  assert.equal(r.composers.stop.can(CHANNEL_ID, MINE), false, "devices not read");
  await r.composers.stop.press(CHANNEL_ID, MINE);
  assert.equal(r.called("send").length, 0);
});

test("a Stop the link did not queue leaves a failed row of the thread's composer with its words; it is dismissed with no store call", async () => {
  const r = rig();
  const controller = await r.of(OWN_THREAD);
  r.answers.send = { is: "refused", why: "not-member" } as Results["channels:send"];
  await r.composers.stop.press(CHANNEL_ID, MINE);
  const [failed] = controller.get().local;
  assert.equal(failed?.control, true);
  assert.equal(failed?.phase, "failed");
  assert.equal(failed?.text, "/stop");
  assert.ok(failed?.line, "it says why");
  controller.dismiss({ entry: failed?.id });
  assert.deepEqual(controller.get().local, []);
  assert.equal(r.called("dismiss").length, 0, "the store never had it");
});

test("a Stop whose call throws leaves the failed row with the generic words", async () => {
  const r = rig();
  const controller = await r.of(OWN_THREAD);
  r.answers.send = () => {
    throw new Error("gone");
  };
  await r.composers.stop.press(CHANNEL_ID, MINE);
  assert.equal(controller.get().local[0]?.line, SENT_THREW);
});

test("a session word goes through the same path: the model picked is one /model word", async () => {
  const r = rig();
  const controller = await r.of(OWN_THREAD);
  await controller.command({
    is: "prompt",
    channel: CHANNEL_ID,
    bot: id(MINI),
    text: "/model opus",
    files: [],
    control: true,
  });
  assert.equal(r.called("send")[0].message.text, "/model opus");
});

// MARK: the registry

test("the emoji panel is the host's", async () => {
  const r = rig();
  const controller = await r.of();
  await controller.emoji();
  assert.equal(r.called("showEmoji").length, 1);
});

test("a dropped registry forgets its controllers and hears nothing", async () => {
  const r = rig();
  const controller = await r.of();
  r.composers.drop();
  r.changed(CHANNEL_PLACE, state({ text: "later", generation: 9 }));
  assert.equal(controller.get().text, "", "the dropped controller is not told");
  const next = r.composers.of(CHANNEL_PLACE);
  assert.notEqual(next, controller);
  r.changed(CHANNEL_PLACE, state({ text: "later", generation: 9 }));
  await settle();
  assert.equal(next.get().text, "later", "the registry still listens for new controllers");
  assert.equal(placeKey(CHANNEL_PLACE), placeKey({ channel: CHANNEL_ID }));
});

// MARK: a refused or failed call gives the text back only into an empty field (plan 5.3)

test("a refused send does not overwrite the text typed during the call, and says why", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello", id(MINI)));
  const answer = later<Results["composer:send"]>();
  r.answers.sendDraft = () => answer.promise;
  const sending = controller.send();
  await settle();
  controller.edit(say("typed during"));
  r.frame();
  answer.resolve({ is: "refused", line: "This message cannot be sent." });
  await sending;
  const now = controller.get();
  assert.deepEqual([now.text, now.label], ["typed during", undefined]);
  assert.equal(now.notice?.text, "This message cannot be sent.");
});

test("a send that threw does not overwrite a bot picked during the call either", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello"));
  const answer = later<Results["composer:send"]>();
  r.answers.sendDraft = () => answer.promise;
  const sending = controller.send();
  await settle();
  controller.edit(say("", id(MINI)));
  r.frame();
  answer.reject(new Error("host gone"));
  await sending;
  const now = controller.get();
  assert.deepEqual([now.text, now.label], ["", id(MINI)]);
  assert.equal(now.notice?.text, SENT_THREW);
});

test("a text typed and deleted during the call counts as typed: nothing is given back over it", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello"));
  const answer = later<Results["composer:send"]>();
  r.answers.sendDraft = () => answer.promise;
  const sending = controller.send();
  await settle();
  controller.edit(say("x"));
  controller.edit(say(""));
  answer.resolve({ is: "refused", line: "No." });
  await sending;
  assert.equal(controller.get().text, "");
  assert.equal(controller.get().notice?.text, "No.");
});

test("a stale answer whose read of main's draft fails gives the cleared text back, with the failure's words", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello"));
  r.answers.sendDraft = { is: "stale", generation: 4 };
  r.answers.draft = () => {
    throw new Error("ipc dropped");
  };
  await controller.send();
  const now = controller.get();
  assert.deepEqual([now.text, now.sending], ["hello", false]);
  assert.equal(now.notice?.text, SENT_THREW);
});

// MARK: a call that failed is made again

test("a first read that failed is made again by the next event of the place, which takes its state", async () => {
  const r = rig();
  let failures = 1;
  r.answers.draft = () => {
    if (failures-- > 0) throw new Error("ipc dropped");
    return state({ text: "kept", generation: 3 });
  };
  const controller = await r.of();
  assert.equal(controller.get().loaded, false);
  controller.edit(say("lost"));
  assert.equal(controller.get().text, "", "an edit before the draft is loaded is ignored");
  r.changed(CHANNEL_PLACE, state({ text: "told", generation: 2 }));
  await settle();
  assert.equal(r.called("draft").length, 2);
  assert.equal(controller.get().loaded, true);
  assert.equal(controller.get().generation, 3);
});

test("a first read that failed is made again by the effect of a new mount or of a changed controller, once at a time", async () => {
  const r = rig();
  let failures = 1;
  r.answers.draft = () => {
    if (failures-- > 0) throw new Error("ipc dropped");
    return state({ text: "kept" });
  };
  const controller = await r.of();
  assert.equal(controller.get().loaded, false);
  void controller.load();
  void controller.load();
  await settle();
  assert.equal(r.called("draft").length, 2, "one more read for the two effects");
  assert.equal(controller.get().loaded, true);
  void controller.load();
  await settle();
  assert.equal(r.called("draft").length, 2, "a loaded place is not read again");
});

test("asking for a place, again and again as a render does, starts no read: only the controller's own load does", async () => {
  const r = rig();
  r.answers.draft = () => {
    throw new Error("ipc dropped");
  };
  const controller = r.composers.of(CHANNEL_PLACE);
  assert.equal(r.composers.of(CHANNEL_PLACE), controller);
  r.composers.of(CHANNEL_PLACE);
  await settle();
  assert.equal(r.called("draft").length, 0, "a render with a persistent failure sends nothing");
  assert.equal(controller.get().loaded, false);
  void controller.load();
  await settle();
  assert.equal(r.called("draft").length, 1, "the effect's load is the one read");
});

test("a set that main did not keep, whose read of main's draft fails, is set again by the next flush", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("one"));
  r.answers.setDraft = { kept: false, generation: 5 };
  r.answers.draft = () => {
    throw new Error("ipc dropped");
  };
  r.frame();
  await settle();
  assert.equal(r.called("setDraft").length, 1);
  r.answers.setDraft = { kept: true, generation: 5 };
  controller.flush();
  await settle();
  assert.equal(r.called("setDraft").length, 2, "the page's text is still not main's");
});

test("a set that was rejected is set again by the next flush, with the text kept", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("important"));
  r.answers.setDraft = () => {
    throw new Error("ipc dropped");
  };
  r.frame();
  await settle();
  r.answers.setDraft = { kept: true, generation: 1 };
  controller.flush();
  await settle();
  assert.deepEqual(
    r.called("setDraft").map((s) => s.text),
    ["important", "important"],
  );
  controller.flush();
  await settle();
  assert.equal(r.called("setDraft").length, 2, "once it is kept nothing is sent again");
});

test("a chip's file attached to the next draft during a send stays; only the sent files go", async () => {
  const r = rig();
  const sentFile = { id: "f1", name: "a.png", type: "image/png", size: 5 };
  const newFile = { id: "f2", name: "b.png", type: "image/png", size: 5 };
  r.answers.draft = state({ files: [sentFile] });
  const controller = await r.of();
  controller.edit(say("hello", id(MINI)));
  const answer = later<Results["composer:send"]>();
  r.answers.sendDraft = () => answer.promise;
  const sending = controller.send();
  await settle();
  r.changed(CHANNEL_PLACE, state({ files: [sentFile, newFile] }));
  answer.resolve({ is: "sent", entry: "e1", generation: 2 });
  await sending;
  assert.deepEqual(
    controller.get().files.map((file) => file.id),
    ["f2"],
  );
});

test("a chip that main still holds stays: a false answer or a rejection reads the draft again", async () => {
  const r = rig();
  const files = [
    { id: "f1", name: "a.png", type: "image/png", size: 5 },
    { id: "f2", name: "b.png", type: "image/png", size: 5 },
  ];
  r.answers.draft = state({ files });
  const controller = await r.of();
  r.answers.removeFile = false;
  r.answers.draft = state({ files: [files[1] as (typeof files)[number]] });
  await controller.removeFile("f1");
  assert.equal(r.called("draft").length, 2);
  assert.deepEqual(
    controller.get().files.map((file) => file.id),
    ["f2"],
    "main's files are the truth",
  );
  r.answers.removeFile = () => {
    throw new Error("ipc dropped");
  };
  r.answers.draft = state({ files });
  await controller.removeFile("f1");
  assert.deepEqual(
    controller.get().files.map((file) => file.id),
    ["f1", "f2"],
    "a rejection does not drop the chip",
  );
});

test("an entry whose settle was rejected is asked again", async () => {
  const r = rig();
  const controller = await r.of();
  r.answers.settled = () => {
    throw new Error("ipc dropped");
  };
  controller.settle(["e1"]);
  await settle();
  r.answers.settled = undefined;
  controller.settle(["e1"]);
  await settle();
  assert.equal(r.called("settled").length, 2);
  controller.settle(["e1"]);
  assert.equal(r.called("settled").length, 2, "once answered it is not asked again");
});

test("an emoji panel the host could not open is no unhandled rejection", async () => {
  const r = rig();
  const controller = await r.of();
  r.answers.showEmoji = () => {
    throw new Error("no panel");
  };
  await controller.emoji();
  assert.equal(r.called("showEmoji").length, 1);
});

// MARK: the field's change is a thunk, read in the frame (U7b)

/** A change that counts its reads. */
function counted(text: string) {
  const reads = { count: 0 };
  return {
    reads,
    change: {
      read: () => {
        reads.count += 1;
        return { text, markers: [] };
      },
      empty: text === "",
    },
  };
}

test("the draft is read once in the frame, whatever the number of keys before it", async () => {
  const r = rig();
  const controller = await r.of();
  const [a, b, c] = [counted("h"), counted("he"), counted("hel")];
  for (const one of [a, b, c]) controller.edit(one.change);
  assert.deepEqual([a.reads.count, b.reads.count, c.reads.count], [0, 0, 0], "no read per key");
  assert.equal(controller.get().text, "", "the state is the last frame's");
  r.frame();
  await settle();
  assert.deepEqual(
    [a.reads.count, b.reads.count, c.reads.count],
    [0, 0, 1],
    "the last change is read",
  );
  assert.equal(controller.get().text, "hel");
  assert.deepEqual(
    r.called("setDraft").map((call) => call.text),
    ["hel"],
  );
});

test("a send reads the change the frame has not, so the key that sends is never one behind", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("hello", id(MINI)));
  await controller.send();
  assert.equal(r.called("sendDraft")[0].message.text, "hello");
  assert.equal(r.frames.length, 0, "the pending frame went with the send");
});

test("a flush reads the pending change", async () => {
  const r = rig();
  const controller = await r.of();
  const one = counted("late");
  controller.edit(one.change);
  controller.flush();
  assert.equal(one.reads.count, 1);
  assert.equal(controller.get().text, "late");
});

test("a draft main moved drops the change the field announced but nobody read", async () => {
  const r = rig();
  r.answers.draft = state({ generation: 1 });
  const controller = await r.of();
  const one = counted("typed");
  controller.edit(one.change);
  r.changed(CHANNEL_PLACE, state({ text: "from main", generation: 5 }));
  controller.flush();
  assert.equal(one.reads.count, 0, "a read after main's move would overwrite it");
  assert.equal(controller.get().text, "from main");
});

test("an edit before the draft is loaded is dropped: the thunk is never read", async () => {
  const r = rig();
  r.answers.draft = later<DraftState>().promise;
  const controller = r.at();
  const one = counted("early");
  controller.edit(one.change);
  r.frame();
  assert.equal(one.reads.count, 0);
});

test("an edit puts no state but the notice's end: a key makes no render of its own", async () => {
  const r = rig();
  const controller = await r.of();
  let puts = 0;
  controller.subscribe(() => {
    puts += 1;
  });
  controller.edit(say("a"));
  controller.edit(say("ab"));
  assert.equal(puts, 0);
  controller.notify("words");
  controller.edit(say("abc"));
  assert.equal(controller.get().notice, undefined);
});

// MARK: a typed mention, the bot list and the keys of the card

const named = (r: Rig) => {
  r.world.reading = withProfile(withProfile(r.world.reading, MINI, { name: "mini" }), STUDIO, {
    name: "studio",
  });
};

test("a typed `@name ` becomes the label and the rest is given back to the field as Markdown", async () => {
  const r = rig();
  named(r);
  const controller = await r.of();
  const before = controller.get().revision;
  controller.edit(say("@mini fix **it**"));
  r.frame();
  const now = controller.get();
  assert.deepEqual([now.label, now.text, now.typed], [id(MINI), "fix **it**", false]);
  assert.equal(now.revision, before + 1, "the field draws the rest again");
  await settle();
  assert.deepEqual(
    r.called("setDraft").map((c) => [c.text, c.label]),
    [["fix **it**", id(MINI)]],
    "main hears the label and the rest, not the typed mention",
  );
});

test("a name that is no whole bot's, and a thread's `@`, stay text", async () => {
  const r = rig();
  named(r);
  const controller = await r.of();
  controller.edit(say("@min fix"));
  controller.flush();
  assert.deepEqual([controller.get().label, controller.get().text], [undefined, "@min fix"]);
  const thread = await r.of(threadPlace(MINE));
  thread.edit(say("@mini fix"));
  thread.flush();
  assert.deepEqual([thread.get().label, thread.get().text], [undefined, "@mini fix"]);
});

test("the list opens on a leading `@`, Return picks the highlighted bot, Down moves without wrapping", async () => {
  const r = rig();
  named(r);
  const controller = await r.of();
  controller.edit(say("@"));
  assert.equal(controller.listKey({ key: "ArrowDown" }), true);
  assert.equal(controller.listKey({ key: "ArrowDown" }), true);
  assert.equal(controller.get().picker.index, 1, "two bots: the index stops at the last");
  assert.equal(controller.listKey({ key: "Enter" }), true);
  const now = controller.get();
  assert.deepEqual(
    [now.label, now.text, now.picker],
    [id(STUDIO), "", { closed: false, index: 0 }],
  );
  await settle();
  r.frame();
  assert.equal(controller.listKey({ key: "Enter" }), false, "no list, no key taken");
});

test("Escape closes the list and keeps the text; a new lone `@` opens it again", async () => {
  const r = rig();
  named(r);
  const controller = await r.of();
  controller.edit(say("@m"));
  assert.equal(controller.listKey({ key: "Escape" }), true);
  assert.equal(controller.get().picker.closed, true);
  assert.equal(controller.get().text, "@m");
  assert.equal(controller.listKey({ key: "Enter" }), false, "closed: Return is the card's");
  controller.edit(say(""));
  controller.edit(say("@"));
  assert.equal(controller.listKey({ key: "Escape" }), true, "the list was open again");
});

test("Shift and an input method's text keep the keys from the list", async () => {
  const r = rig();
  named(r);
  const controller = await r.of();
  controller.edit(say("@"));
  assert.equal(controller.listKey({ key: "Enter", shift: true }), false);
  assert.equal(controller.listKey({ key: "Tab", marked: true }), false);
});

test("Backspace at the start takes the label away, and only where there is one", async () => {
  const r = rig();
  const controller = await r.of();
  assert.equal(controller.backspaceAtStart(), false);
  controller.edit(say("hello", id(MINI)));
  assert.equal(controller.backspaceAtStart(), true);
  const now = controller.get();
  assert.deepEqual([now.label, now.text], [undefined, "hello"]);
  await settle();
  r.frame();
  await settle();
  assert.deepEqual(
    r.called("setDraft").map((c) => c.label),
    [undefined],
    "main hears the label gone",
  );
  const panel = await r.of({ channel: CHANNEL_ID, panel: true });
  panel.edit(say("hello", id(MINI)));
  assert.equal(panel.backspaceAtStart(), false, "the panel's label is its bot's");
});

test("the mention button types the `@` in a channel with a bot to choose, and does nothing in a thread", async () => {
  const r = rig();
  const controller = await r.of();
  assert.equal(controller.startMention(), true);
  assert.equal(controller.get().text, "@");
  assert.equal(controller.startMention(), false, "the text is not empty any more");
  const thread = await r.of(threadPlace(MINE));
  assert.equal(thread.startMention(), false);
});

test("the bot's guess becomes the text as typed, and main hears it", async () => {
  const r = rig();
  const controller = await r.of(threadPlace(MINE));
  controller.give("run the tests");
  const now = controller.get();
  assert.deepEqual([now.text, now.typed], ["run the tests", true]);
  r.frame();
  await settle();
  assert.deepEqual(
    r.called("setDraft").map((c) => c.text),
    ["run the tests"],
  );
});

test("a file main holds is taken once, and the formatting row toggles", async () => {
  const r = rig();
  const controller = await r.of();
  const file = { id: "f1", name: "a.txt", type: "text/plain", size: 3 };
  controller.took(file);
  controller.took(file);
  assert.deepEqual(controller.get().files, [file]);
  controller.toggleFormatting();
  assert.equal(controller.get().formatting, true);
  controller.toggleFormatting();
  assert.equal(controller.get().formatting, false);
});

// MARK: the bot list, a closed controller, and the text given back as it was

test("no message goes while the bot list is open, as Swift's canSend has it: the Send button's press is taken by nothing", async () => {
  const r = rig();
  named(r);
  const controller = await r.of();
  controller.edit(say("@"));
  await controller.send();
  assert.equal(
    r.called("sendDraft").length,
    0,
    "the list is open: Return picks, a press sends nothing",
  );
  controller.listKey({ key: "Escape" });
  await controller.send();
  assert.equal(r.called("sendDraft").length, 1, "the list closed: `@` is the text it is");
});

test("a controller that is closed sends nothing to main: neither its pending edit nor a flush", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit(say("secret words"));
  r.composers.drop();
  controller.flush();
  r.frame();
  await settle();
  assert.equal(r.called("setDraft").length, 0, "a draft for an unpaired place stays here");
  assert.equal(controller.get().text, "", "the pending edit was not read either");
});

test("a text given back after a refused send is the bot's guess as typed, not Markdown to read back", async () => {
  const r = rig();
  const controller = await r.of(threadPlace(MINE));
  controller.give("run **the** tests");
  r.answers.sendDraft = { is: "refused", line: "This message cannot be sent." };
  await controller.send();
  const now = controller.get();
  assert.deepEqual([now.text, now.typed], ["run **the** tests", true]);
  assert.equal(now.notice?.text, "This message cannot be sent.");
});

test("a text given back after a stale answer whose draft cannot be read is as typed too", async () => {
  const r = rig();
  const controller = await r.of(threadPlace(MINE));
  controller.give("run **the** tests");
  r.answers.sendDraft = { is: "stale" } as never;
  r.answers.draft = () => {
    throw new Error("gone");
  };
  await controller.send();
  const now = controller.get();
  assert.deepEqual([now.text, now.typed], ["run **the** tests", true]);
});

test("a text that was typed is given back as Markdown to read, as before", async () => {
  const r = rig();
  const controller = await r.of(threadPlace(MINE));
  controller.edit(say("run **the** tests"));
  r.answers.sendDraft = { is: "refused", line: "no" };
  await controller.send();
  assert.deepEqual([controller.get().text, controller.get().typed], ["run **the** tests", false]);
});

test("a marker taken out of the draft goes with its U+FFFC, and the main process hears it", async () => {
  const r = rig();
  const controller = await r.of();
  controller.edit({
    read: () => ({ text: "a\uFFFCb\uFFFC", markers: ["m1", "m2"] }),
    empty: false,
  });
  controller.removeMarker("m1");
  const now = controller.get();
  assert.deepEqual([now.text, now.markers], ["ab\uFFFC", ["m2"]]);
  controller.removeMarker("absent");
  assert.deepEqual(
    controller.get().markers,
    ["m2"],
    "a marker the draft does not hold changes nothing",
  );
  r.frame();
  await settle();
  assert.deepEqual(r.called("setDraft").at(-1).markers, ["m2"]);
});

test("two words of one press go one after the other, and the second stays when the first was not queued", async () => {
  const word = (text: string) => ({
    is: "prompt" as const,
    channel: CHANNEL_ID,
    bot: id(MINI),
    text,
    files: [],
    control: true,
  });
  const queued = { is: "queued" as const, name: "ab".repeat(16) };
  for (const first of [queued, { is: "ended" as const }, new Error("gone")]) {
    const r = rig();
    const controller = await r.of(OWN_THREAD);
    let answer = () => {};
    r.answers.send = () =>
      r.called("send").length > 1
        ? queued
        : new Promise((resolve, reject) => {
            answer = () => (first instanceof Error ? reject(first) : resolve(first));
          });
    const texts = () => r.called("send").map((call) => call.message.text);
    const done = controller.command(word("/bypass off"), word("/plan off"));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(texts(), ["/bypass off"], "nothing overtakes the first word");
    answer();
    await done;
    assert.deepEqual(texts(), first === queued ? ["/bypass off", "/plan off"] : ["/bypass off"]);
    assert.equal(controller.get().local.length, first === queued ? 0 : 1);
  }
});
