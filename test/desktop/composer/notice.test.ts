/**
 * The notice of an update at a bot's first message (#696, 3.7): the main process asks for it where the message leaves, keeps the words
 * with the place in memory and tells each composer of the place. Run through the product's own parts: the main half as the apps wire it
 * with its router and its rights, the drafts, the set-up and message-window flows, the versions store and the pages' controllers. The
 * link's process answers each send, and the windows are the test's.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import {
  type BotVersion,
  type Content,
  type DraftState,
  type Events,
  type HostApi,
  REQUESTS,
  type Sent,
  WINDOWS,
  type WindowKind,
} from "../../../app/host-interface.ts";
import type { ToLink } from "../../../app/link-wire.ts";
import { composerHandlers } from "../../../app/main/composer-handlers.ts";
import { createMainHalf, type MainWindows } from "../../../app/main/main-half.ts";
import { createComposers } from "../../../app/pages/composer/view/composers.ts";
import type { Controller } from "../../../app/pages/composer/view/controller.ts";
import { nodeTime } from "../../../desktop/link-node/time.ts";
import { DEFAULT_PREFS } from "../../../desktop/main/prefs.ts";
import { createVersions } from "../../../desktop/main/versions.ts";
import {
  CHANNEL_ID,
  CHANNEL_PLACE,
  conversation,
  devices,
  id,
  MINE,
  MINI,
  shows,
  threadPlace,
} from "./rig.ts";
import { withBound, withProfile } from "./world.ts";

/** The words that follow the bot's name, which the card puts before them. */
const WORDS = "runs pardner 0.17.0, and 0.18.0 is out. Update it in Settings, About.";
const THREAD_PLACE = threadPlace(MINE);

/** The bot's entry of the versions with a newer version to install. */
const entry = (more: Partial<BotVersion> = {}): BotVersion => ({
  bot: id(MINI),
  served: true,
  version: "0.17.0",
  newer: "0.18.0",
  phase: { kind: "idle" },
  relays: [],
  old: false,
  asking: false,
  ...more,
});
/** The entry with no newer version: the bot runs `version`, or it has not said yet whether one is out. */
const bare = (version: string): BotVersion => {
  const { newer: _, ...rest } = entry({ version });
  return rest;
};

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise<void>((done) => setImmediate(done));
};
const say = (text: string) => ({
  read: () => shows({ text, label: id(MINI) }),
  empty: text === "",
});

/** What the card draws: the page's own notice, else the update's words. */
const drawn = (controller: Controller) => {
  const { notice, update } = controller.get();
  return notice?.text ?? update?.words;
};

/** How a message of the channel's composer leaves: as a plain send, after the message window, or after a set-up. */
type Way = "send" | "start" | "setup";

interface Options {
  way?: Way;
  /** The Mac's main process gives the versions; the phone's has none. */
  versions?: boolean;
}

function rig({ way = "send", versions = true }: Options = {}) {
  // The windows of the app: each is a page the router knows by its id and origin.
  const pages = new Map<number, Set<(heard: Events["composer:changed"]) => void>>();
  const ends = new Map<number, () => void>();
  let lastWindow = 0;
  let formWindow: number | undefined;
  /** Every request a page made, in order. */
  const asked: string[] = [];
  const open = (kind: WindowKind, content?: Content) => {
    const number = ++lastWindow;
    const heard = new Set<(heard: Events["composer:changed"]) => void>();
    pages.set(number, heard);
    half.router.add(
      {
        id: number,
        send: (event: string, payload: unknown) => {
          if (event !== "composer:changed") return;
          const copy = structuredClone(payload) as Events["composer:changed"];
          setImmediate(() => {
            for (const hear of pages.get(number) ?? []) hear(copy);
          });
        },
        once: (_event: string, ended: () => void) => void ends.set(number, ended),
        on: () => {},
      } as never,
      kind,
      content,
    );
    return number;
  };
  const end = (number: number) => {
    pages.delete(number);
    ends.get(number)?.();
  };

  const windows: MainWindows = {
    open: async (content) => {
      formWindow = open("form", content);
      return { is: "opened" };
    },
    close: end,
    setupWindow: () => formWindow,
    startWindow: () => formWindow,
    composerOpen: () => false,
    closeComposer: () => {},
    phase: () => {},
  };
  const half = createMainHalf(() => windows);
  const store = createVersions({
    router: half.router,
    prefs: { get: async () => DEFAULT_PREFS },
    storePrefs: async () => undefined,
    notify: () => {},
    pressApp: () => {},
  });
  /** What the main window tells of the bots, and the turns its windows hear of it on. */
  const tell = async (...bots: BotVersion[]) => {
    store.tell({ app: "0.9.0", bots });
    await settle();
  };
  store.tell({ app: "0.9.0", bots: [entry()] });
  Object.assign(half.main, composerHandlers(half.drafts, half.setups, half.starts), {
    setupStep: (from: { id: number }, { step }: { step: "started" | "done" }) =>
      half.setups.step(from.id, step),
  });

  // The link's process: it answers each send, or says it could not.
  let answer: Sent | undefined = { is: "queued", name: "ab".repeat(16) };
  let sends = 0;
  const link = new EventEmitter();
  half.forkLink({
    ...nodeTime,
    fork: () =>
      Object.assign(link, {
        postMessage(message: ToLink) {
          if (message.is !== "call" || message.channel !== "channels:send") return;
          sends++;
          const value = answer;
          setImmediate(() =>
            link.emit(
              "message",
              value === undefined
                ? { is: "fault", id: message.id, why: "down" }
                : { is: "result", id: message.id, value },
            ),
          );
        },
        kill: () => true,
      }),
    init: { data: "/tmp/data", set: "dev", ownName: "mini" },
    prefs: { get: async () => DEFAULT_PREFS },
    ...(versions && { versions: store }),
  });

  // A bot with a profile is asked to be set up where it is not bound, and gets the message window where it is.
  const known = withProfile(conversation(), MINI, {
    name: "mini",
    root: "/srv/code",
    folders: ["demo"],
  });
  const readings = { send: conversation(), setup: known, start: withBound(known, MINI) };
  const world = () => ({
    reading: readings[way],
    devices: devices(),
    // A faulted channel takes no message window and no set-up: a labelled message goes as a plain send.
    ...(way === "send" && {
      channels: { outboxes: {}, undelivered: {}, faulted: [CHANNEL_ID], unreadable: [] },
    }),
  });

  /** A window of `kind` with its own page: its requests go through the router, which checks its rights. */
  const window = (kind: "main" | "composer" | "thread") => {
    const number = open(kind);
    const call = (channel: string, argument?: unknown) => {
      asked.push(channel);
      return half.router
        .route(
          { id: number, origin: WINDOWS[kind].origin },
          channel,
          argument === undefined ? [] : [structuredClone(argument)],
        )
        .then((value) => structuredClone(value));
    };
    const host = Object.fromEntries(
      Object.entries(REQUESTS).map(([channel, request]) => [
        request.as,
        (argument?: unknown) => call(channel, argument),
      ]),
    );
    const frames: (() => void)[] = [];
    const composers = createComposers({
      host: {
        ...host,
        onComposerChanged: (listener: (heard: Events["composer:changed"]) => void) => {
          pages.get(number)?.add(listener);
          return () => void pages.get(number)?.delete(listener);
        },
      } as unknown as HostApi,
      world,
      changes: () => () => {},
      frame: (run) => {
        frames.push(run);
        return () => void frames.splice(frames.indexOf(run), 1);
      },
    });
    const at = async (place = CHANNEL_PLACE) => {
      const controller = composers.of(place);
      await controller.load();
      await settle();
      return controller;
    };
    /** What the owner types, and the frame that sets it. */
    const type = async (controller: Controller, text: string) => {
      controller.edit(say(text));
      for (const run of frames.splice(0)) run();
      await settle();
    };
    const send = async (controller: Controller, text: string) => {
      await type(controller, text);
      await controller.send();
      await settle();
    };
    return { number, at, type, send, close: () => end(number) };
  };

  /** A request of the form window the last open made. */
  const form = async (channel: string, argument: unknown) => {
    await half.router.route({ id: formWindow as number, origin: WINDOWS.form.origin }, channel, [
      argument,
    ]);
    await settle();
  };

  return {
    half,
    window,
    form,
    asked,
    versions: store,
    tell,
    sends: () => sends,
    linkAnswers: (next: Sent | undefined) => {
      answer = next;
    },
  };
}

test("the message window's Send shows the words on the channel's composer that asked for it", async () => {
  const r = rig({ way: "start" });
  const main = r.window("main");
  const channel = await main.at();
  await main.send(channel, "fix it");
  assert.equal(r.sends(), 0, "the message waits for the window's Send");
  await r.form("start:send", {});
  assert.equal(r.sends(), 1);
  assert.deepEqual(channel.get().update, { bot: id(MINI), words: WORDS });
});

test("a message held for a set-up shows the words when it leaves, and not before", async () => {
  const r = rig({ way: "setup" });
  const main = r.window("main");
  const channel = await main.at();
  await main.send(channel, "fix it");
  await r.form("setup:step", { step: "started" });
  assert.equal(r.sends(), 0);
  assert.equal(drawn(channel), undefined);
  await r.form("setup:step", { step: "done" });
  assert.equal(r.sends(), 1);
  assert.equal(drawn(channel), WORDS);
});

test("a plain send in a thread says the words once, and closed they are gone for good", async () => {
  const r = rig();
  const own = r.window("thread");
  const thread = await own.at(THREAD_PLACE);
  await own.send(thread, "and the tests");
  assert.equal(drawn(thread), WORDS);
  thread.closeUpdate();
  await settle();
  assert.equal(drawn(thread), undefined);
  await own.send(thread, "once more");
  assert.equal(r.sends(), 2);
  assert.equal(drawn(thread), undefined, "once for each bot in a launch");
  const later = await r.window("main").at(THREAD_PLACE);
  assert.equal(drawn(later), undefined);
});

test("the composer's own window closes at the send: the composer of the place that opened it shows the words", async () => {
  const r = rig();
  const main = r.window("main");
  const channel = await main.at();
  const own = r.window("composer");
  const written = await own.at();
  await own.send(written, "fix it");
  own.close();
  await settle();
  assert.equal(r.sends(), 1);
  assert.equal(drawn(channel), WORDS);
});

test("a composer loaded later reads the words with the draft", async () => {
  const r = rig();
  const main = r.window("main");
  await main.send(await main.at(), "fix it");
  assert.equal(drawn(await r.window("composer").at()), WORDS);
});

test("a send that failed shows no words and keeps the bot's notice for the next message", async () => {
  const r = rig();
  const main = r.window("main");
  const channel = await main.at();
  r.linkAnswers(undefined);
  await main.send(channel, "fix it");
  assert.equal(r.sends(), 1);
  assert.equal(drawn(channel), undefined);
  r.linkAnswers({ is: "queued", name: "cd".repeat(16) });
  await main.send(channel, "again");
  assert.equal(drawn(channel), WORDS);
});

test("with no versions, as on the phone, a message goes and no words are kept", async () => {
  const r = rig({ versions: false });
  const main = r.window("main");
  const channel = await main.at();
  await main.send(channel, "fix it");
  assert.equal(r.sends(), 1);
  assert.equal(drawn(channel), undefined);
});

test("a key takes no words away, and the composer's own window shows the same ones, closed in both", async () => {
  const r = rig();
  const main = r.window("main");
  const channel = await main.at();
  await main.send(channel, "fix it");
  await main.type(channel, "a");
  assert.equal(drawn(channel), WORDS);
  const own = await r.window("composer").at();
  assert.deepEqual([drawn(channel), drawn(own)], [WORDS, WORDS]);
  own.closeUpdate();
  await settle();
  assert.deepEqual([drawn(channel), drawn(own)], [undefined, undefined]);
});

test("a refusal covers the words, and closing it tells main nothing: they are there again after it", async () => {
  const r = rig();
  const main = r.window("main");
  const channel = await main.at();
  await main.send(channel, "fix it");
  channel.notify("This file is too big.");
  assert.equal(drawn(channel), "This file is too big.");
  r.asked.length = 0;
  channel.closeNotice();
  await settle();
  assert.deepEqual(r.asked, []);
  assert.equal(drawn(channel), WORDS);
  assert.equal(drawn(await r.window("composer").at()), WORDS);
});

test("the next message from the place takes the words away", async () => {
  const r = rig();
  const main = r.window("main");
  const channel = await main.at();
  await main.send(channel, "fix it");
  assert.equal(drawn(channel), WORDS);
  await main.send(channel, "and the tests");
  assert.equal(r.sends(), 2);
  assert.equal(drawn(channel), undefined);
});

test("a place dropped before the link answers uses no notice up", async () => {
  const r = rig();
  const main = r.window("main");
  const channel = await main.at();
  await main.type(channel, "fix it");
  const sending = channel.send();
  // The draft left for the link; the channel is removed before the answer.
  while (r.sends() === 0) await new Promise<void>((done) => setImmediate(done));
  r.half.drafts.forgetChannel(CHANNEL_ID);
  await sending;
  await settle();
  assert.equal(drawn(channel), undefined);
  assert.equal(r.versions.banner(id(MINI))?.words, WORDS, "not said yet");
});

test("a pairing that ends takes the words with the place, and none is written to the phone's file", async () => {
  const r = rig();
  const main = r.window("main");
  const channel = await main.at();
  await main.send(channel, "fix it");
  await main.type(channel, "next");
  assert.doesNotMatch(JSON.stringify(r.half.drafts.saved()), /pardner/);
  r.half.drafts.phase({ is: "unpaired" } as never);
  await settle();
  assert.equal(drawn(channel), undefined);
  const after: DraftState = r.half.drafts.draft(
    { id: main.number, kind: "main", binding: null },
    { place: CHANNEL_PLACE },
  );
  assert.equal(after.update, undefined);
});

/** The words shown on a channel's composer and on the composer's own window, opened on the same place. */
async function shownTwice() {
  const r = rig();
  const main = r.window("main");
  const channel = await main.at();
  await main.send(channel, "fix it");
  const own = await r.window("composer").at();
  assert.deepEqual([drawn(channel), drawn(own)], [WORDS, WORDS]);
  const both = () => [drawn(channel), drawn(own)];
  return { r, main, channel, both };
}

test("once the bot was updated the words go in every window, and the bot is not told of again", async () => {
  const { r, main, channel, both } = await shownTwice();
  await r.tell(bare("0.18.0"));
  assert.deepEqual(both(), [undefined, undefined]);
  await r.tell(entry({ version: "0.18.0", newer: "0.19.0" }));
  await main.send(channel, "and the tests");
  assert.deepEqual(both(), [undefined, undefined]);
});

test("the words go once the versions no longer find the bot updatable, or name other versions", async () => {
  const text = "update the relay first";
  const cases: [string, BotVersion[]][] = [
    ["blocked", [entry({ blocked: text })]],
    ["a dev pack", [entry({ build: "abcdef0" })]],
    ["a part too old", [entry({ compat: { kind: "too-old", text } })]],
    ["a later newer version", [entry({ newer: "0.19.0" })]],
    ["another version running", [entry({ version: "0.17.1" })]],
    ["none newer", [bare("0.17.0")]],
    ["no such bot", []],
  ];
  for (const [name, bots] of cases) {
    const { r, both } = await shownTwice();
    await r.tell(...bots);
    assert.deepEqual(both(), [undefined, undefined], name);
  }
});

test("an update under way keeps the words, and so does a state that changes nothing they name", async () => {
  const { r, both } = await shownTwice();
  const kept: [string, BotVersion][] = [
    ["a press on its way", entry({ asking: true })],
    ["installing", entry({ phase: { kind: "installing", version: "0.18.0" } })],
    [
      "restarting on the new version",
      { ...bare("0.18.0"), phase: { kind: "restarting", version: "0.18.0" } },
    ],
    ["failed", entry({ phase: { kind: "failed", version: "0.18.0", text: "no room" } })],
    ["offline", entry({ old: true })],
    ["a part not known", entry({ compat: { kind: "unknown", text: "not known" } })],
  ];
  for (const [name, told] of kept) {
    await r.tell(told);
    assert.deepEqual(both(), [WORDS, WORDS], name);
  }
});

test("a main window gone, and one opened again before the bot answered it, take no words away", async () => {
  for (const end of [bare("0.18.0"), bare("0.17.0")]) {
    const r = rig();
    const main = r.window("main");
    const own = r.window("thread");
    const thread = await own.at(THREAD_PLACE);
    await own.send(thread, "and the tests");
    main.close();
    await settle();
    assert.equal(drawn(thread), WORDS);
    r.window("main");
    // What a main window tells as it opens: no device read, then a bot that has not answered.
    await r.tell();
    await r.tell(bare("0.17.0"));
    assert.equal(drawn(thread), WORDS);
    // It answers: the same update is still out, and then, whatever it says, it is a finding again.
    await r.tell(entry());
    assert.equal(drawn(thread), WORDS);
    await r.tell(end);
    assert.equal(drawn(thread), undefined, end.version);
  }
});

test("words said with no main window open are kept by the next one until it hears the bot", async () => {
  const r = rig();
  const main = r.window("main");
  const own = r.window("thread");
  const thread = await own.at(THREAD_PLACE);
  main.close();
  await own.send(thread, "and the tests");
  assert.equal(drawn(thread), WORDS);
  r.window("main");
  await r.tell();
  assert.equal(drawn(thread), WORDS);
});

test("a main window opened again that reads another version of the bot takes the words away", async () => {
  const r = rig();
  const main = r.window("main");
  const own = r.window("thread");
  const thread = await own.at(THREAD_PLACE);
  await own.send(thread, "and the tests");
  main.close();
  r.window("main");
  await r.tell(bare("0.18.0"));
  assert.equal(drawn(thread), undefined);
});
