/**
 * The side column's rules (P8 plan 4, "The side column"): what the column draws, the
 * views' buttons, when a panel closes, which bot a panel asks and the thread read under a card. The column on
 * screen is `side.window.ts`'s.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  afterButton,
  closesOnChange,
  drawnSide,
  drawsThread,
  panelBot,
  repositoryBot,
} from "../../../app/pages/panels/column/side.ts";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import {
  emptyReading,
  type ReadingState,
  setBotLabels,
  setBotNames,
  setOwn,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { threadChoice } from "../../../app/pages/shell/state.ts";
import { CHANNEL, hexOf, messageView } from "../reading/fixtures.ts";

const FILES = { files: true };
const NONE = { files: false };

test("the thread's panel is drawn only while a thread is open", () => {
  assert.equal(drawnSide("thread", true, FILES), "thread");
  assert.equal(
    drawnSide("thread", false, FILES),
    undefined,
    "a thread that settled as a word or went",
  );
});

test("the Files panel is drawn with or without a thread", () => {
  assert.equal(drawnSide("files", false, FILES), "files");
  assert.equal(drawnSide("files", true, FILES), "files");
});

test("a panel that is not offered closes the column, and comes back with the offer", () => {
  assert.equal(drawnSide("files", true, NONE), undefined, "not the thread: closed");
  assert.equal(drawnSide("files", false, NONE), undefined);
  assert.equal(drawnSide("files", true, FILES), "files");
  assert.equal(drawnSide("thread", true, NONE), "thread");
});

test("a header button shows its panel, and goes back to the thread when it was showing", () => {
  assert.equal(afterButton("files", undefined), "files");
  assert.equal(
    afterButton("files", "files"),
    "thread",
    "pressed again: the thread, or closed with none",
  );
  assert.equal(afterButton("files", "thread"), "files");
});

test("the thread is drawn, and so read, only while the column shows it and no card covers it", () => {
  assert.equal(drawsThread("thread", false), true);
  assert.equal(drawsThread("thread", true), false, "under a card");
  assert.equal(drawsThread("files", false), false);
  assert.equal(drawsThread(undefined, false), false);
});

test("a panel closes when the column moves to another channel, unless the chosen thread is of that one", () => {
  assert.equal(closesOnChange("a", "a", undefined), false);
  assert.equal(closesOnChange("a", "b", undefined), true);
  assert.equal(closesOnChange("a", "b", "a"), true);
  assert.equal(closesOnChange("a", "b", "b"), false);
});

// MARK: the store

const opened = { channel: "a", root: "one" };

test("opening a thread shows it, closing closes the panel too", () => {
  const store = threadChoice();
  store.show({ is: "files", channel: "a" });
  assert.deepEqual(store.panel(), { is: "files", channel: "a" });
  store.choose(opened);
  assert.equal(store.panel(), undefined, "the column is the thread's");
  assert.equal(store.get(), opened);
  store.show({ is: "files", channel: "a" });
  assert.equal(store.get(), opened, "the thread stays open under a panel");
  // The same thread opened again also shows it.
  store.choose(opened);
  assert.equal(store.panel(), undefined);
  store.show({ is: "files", channel: "a" });
  store.close();
  assert.equal(store.get(), undefined);
  assert.equal(store.panel(), undefined);
});

test("a panel closed from the thread's side leaves the thread, and the listeners hear each move once", () => {
  const store = threadChoice();
  let heard = 0;
  store.subscribe(() => heard++);
  store.choose(opened);
  store.show({ is: "files", channel: "a" });
  store.show(undefined);
  assert.equal(store.panel(), undefined);
  assert.equal(store.get(), opened);
  assert.equal(heard, 3);
  // A choice of channel lets the thread go and leaves the column's rule to the shell.
  store.show({ is: "files", channel: "a" });
  store.follow("b");
  assert.equal(store.get(), undefined);
  assert.deepEqual(store.panel(), { is: "files", channel: "a" });
});

// MARK: the bot a panel asks

const ALICE = 2;
const [ZED, ADA] = [3, 4];
const CHANNEL_ID = hexOf(CHANNEL, 32);
const id = (byte: number) => hexOf(byte, 32);

/** A reading with alice and two bots of hers, and a prompt of hers each bot started a thread on. */
function reading(github: Partial<Record<number, boolean | "repository">>): ReadingState {
  let state = setOwn(emptyReading(), new Set([id(ALICE)]), new Set([id(ZED), id(ADA)]));
  let at = 0;
  const put = (
    row: "prompt" | "started" | "channel",
    sender: number,
    text: object,
    to?: number,
    re?: [number, number],
  ) => {
    at += 1;
    state = takeViews(state, [
      messageView({
        row,
        sender,
        name: at,
        position: at,
        text: text as Record<string, unknown>,
        ...(to !== undefined && { to }),
        ...(re && { re }),
      }),
    ]);
  };
  for (const bot of [ZED, ADA]) {
    put("prompt", ALICE, { text: "go" }, bot);
    put("started", bot, {}, undefined, [ALICE, at]);
  }
  for (const bot of Object.keys(github).map(Number)) {
    put("channel", bot, {
      folder: "/srv/demo",
      state: "usable",
      defaults: { model: "default", effort: "default", mode: "normal" },
      working: [],
      ...(github[bot] === true && { github: true }),
      ...(github[bot] === "repository" && { repository: true }),
    });
  }
  return state;
}

const names = (state: ReadingState): ReadingState => ({
  ...state,
  botNames: new Map([
    [id(ZED), "zed"],
    [id(ADA), "Ada"],
  ]),
});

const threadOf = (state: ReadingState, bot: number): string => {
  const found = [...(state.channels.get(CHANNEL_ID)?.threads.values() ?? [])].find(
    (thread) => thread.bot === id(bot),
  );
  assert.ok(found, `a thread of bot ${bot}`);
  return found.key;
};

test("a panel asks the open thread's bot, else the channel's first set-up bot by name", () => {
  const state = names(reading({ [ZED]: true, [ADA]: false }));
  assert.equal(panelBot(state, CHANNEL_ID, undefined), id(ADA), "Ada before zed, capitals aside");
  assert.equal(panelBot(state, CHANNEL_ID, threadOf(state, ZED)), id(ZED));
  assert.equal(
    panelBot(state, CHANNEL_ID, refKey({ device: id(9), name: "00".repeat(16) })),
    id(ADA),
  );
  assert.equal(panelBot(state, "ff".repeat(32), undefined), undefined, "no such channel");
  assert.equal(panelBot(reading({}), CHANNEL_ID, undefined), undefined, "no bot set up");
  const numbered = setBotNames(
    state,
    new Map([
      [id(ZED), "mac10"],
      [id(ADA), "mac2"],
    ]),
  );
  assert.equal(panelBot(numbered, CHANNEL_ID, undefined), id(ADA), "mac2 before mac10");
  // A label sorts by its bare words: the quotes it is drawn in would put it ahead of every name.
  const claimed = setBotLabels(
    setBotNames(state, new Map([[id(ADA), "a"]])),
    new Map([[id(ZED), "b"]]),
  );
  assert.equal(panelBot(claimed, CHANNEL_ID, undefined), id(ADA), "a before the label b");
});

test("the repository view asks the first bot by name whose state says github or repository", () => {
  const view = (flags: Parameters<typeof reading>[0]) =>
    repositoryBot(names(reading(flags)), CHANNEL_ID);
  assert.equal(view({ [ZED]: true, [ADA]: false }), id(ZED), "Ada's folder has none, zed's has");
  assert.equal(view({ [ZED]: true, [ADA]: true }), id(ADA), "Ada before zed, capitals aside");
  assert.equal(view({ [ZED]: true, [ADA]: "repository" }), id(ADA), "a repository with no host");
  assert.equal(view({ [ZED]: "repository", [ADA]: false }), id(ZED));
  assert.equal(view({ [ZED]: false, [ADA]: false }), undefined);
  assert.equal(view({}), undefined, "no bot told its state");
  assert.equal(repositoryBot(names(reading({ [ZED]: true })), "ff".repeat(32)), undefined);
});

test("the repository view passes over a removed bot, whose state is the last one it ever told", () => {
  const state = names(reading({ [ZED]: true, [ADA]: true }));
  const without = (...gone: number[]) => ({ ...state, goneBots: new Set(gone.map(id)) });
  assert.equal(repositoryBot(without(ADA), CHANNEL_ID), id(ZED));
  assert.equal(repositoryBot(without(ADA, ZED), CHANNEL_ID), undefined);
});
