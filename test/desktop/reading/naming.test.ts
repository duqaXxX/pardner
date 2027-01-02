/**
 * How the screens name what the model holds (`naming.ts`): senders, bots, channels and their pictures, times, day
 * separators and the words of a session. A bot is named by one function; where the app
 * draws an image, the page picks the
 * bytes. Every date is formatted with a locale and a time zone of the test's own.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DevicesState, PendingCard } from "../../../app/host-interface.ts";
import { toHex } from "../../../app/pages/shared/reading/ids.ts";
import { type Message, readMessage } from "../../../app/pages/shared/reading/message.ts";
import {
  activityWords,
  bareChannelName,
  bareSenderName,
  bareTime,
  botDescription,
  botName,
  botPictures,
  busy,
  busySentence,
  byName,
  calendar,
  channelName,
  dateTime,
  day,
  dayLabels,
  dividerWords,
  endedWords,
  initial,
  isLabel,
  lastReplyWords,
  lastTime,
  mention,
  namedBot,
  orderedBots,
  ownPicture,
  repliesWords,
  runLine,
  runningWords,
  senderName,
  shortId,
  shownBot,
  shownText,
  shownTitle,
  statePill,
  stateWords,
  taskWords,
  threadTitle,
  time,
  unreadableWords,
  worked,
} from "../../../app/pages/shared/reading/naming.ts";
import {
  emptyReading,
  type ReadingState,
  setBotAvatars,
  setBotCards,
  setBotLabels,
  setBotNames,
  setOwn,
  takeNames,
  takeProfile,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import { newThread, type Thread } from "../../../app/pages/shared/reading/thread.ts";
import { senderOf } from "../../../app/pages/shared/rows/sender.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { elapsed } from "../../../src/text.ts";
import { lcg } from "../../support/lcg.ts";
import { fakeLink, taken } from "./fake-link.ts";
import { CHANNEL, filled, hexOf, messageView, type ViewOptions } from "./fixtures.ts";

const ALICE = 2;
const BOT = 3;
const id = (byte: number) => hexOf(byte, 32);

const withProfile = (
  state: ReadingState,
  byte: number,
  name: string,
  icon?: Uint8Array,
): ReadingState =>
  takeProfile(state, {
    do: "profile",
    bot: filled(byte, 32),
    profile: { name, ...(icon && { icon }) },
  });

const withName = (state: ReadingState, entry: Record<string, unknown>): ReadingState =>
  takeNames(state, { do: "names", names: [entry] });

const message = (options: ViewOptions): Message => {
  const read = readMessage(messageView(options));
  assert.ok(read, "the view reads");
  return read;
};

/** A thread whose opening message says `text`. */
const rooted = (text: string): Thread => ({
  ...newThread("key"),
  root: message({ text: { markdown: text } }),
});

// MARK: names

test("names fall back to the short id", () => {
  assert.equal(shortId(toHex(new Uint8Array([0xa1, 0x1c, 0xe0, 0x01, 0xff]))), "a11ce001");
  assert.equal(channelName("3f3f3f3f"), "#3f3f3f3f");
  const model = withProfile(emptyReading(), BOT, "mini");
  assert.equal(senderName(id(BOT), model), "mini");
  assert.equal(initial("mini"), "M");
});

test("a channel is its name where one shows, else its short id", () => {
  const model = withName(emptyReading(), {
    row: "channel-name",
    target: filled(1, 32),
    name: "ops",
  });
  assert.equal(channelName(id(1), model), "#ops");
  assert.equal(bareChannelName(id(1), model), "ops");
  assert.equal(channelName(id(1)), "#01010101", "where no names are read");
  assert.equal(channelName(id(2), model), "#02020202");
  assert.equal(bareChannelName(id(2), model), "02020202");
});

test("a bot is named by its display name, then its handle, then its label, then its short id", () => {
  let model = emptyReading();
  assert.equal(botName(id(2), model), shortId(id(2)));
  model = setBotLabels(model, new Map([[id(2), "studio-dev"]]));
  assert.equal(botName(id(2), model), "studio-dev");
  model = withProfile(model, 2, "mini");
  assert.equal(botName(id(2), model), "mini", "the handle beats the pairing label");
  model = setBotNames(model, new Map([[id(2), "Study"]]));
  assert.equal(botName(id(2), model), "Study");
  model = setBotNames(model, new Map());
  assert.equal(botName(id(2), model), "mini", "a display name that went leaves the handle");
});

test("two bots go by name, numbers as numbers, and by id when the names tie", () => {
  const sorted = (...names: string[]) =>
    names
      .map((name, at) => ({ id: id(9 - at), name }))
      .sort(byName)
      .map((bot) => [bot.name, bot.id]);
  assert.deepEqual(sorted("mac10", "mac2"), [
    ["mac2", id(8)],
    ["mac10", id(9)],
  ]);
  assert.deepEqual(sorted("mac2", "mac02"), [
    ["mac02", id(8)],
    ["mac2", id(9)],
  ]);
});

test("a sender that is a bot is named as a bot", () => {
  let model = withProfile(emptyReading(), 2, "mini");
  model = setBotNames(
    model,
    new Map([
      [id(2), "Study"],
      [id(3), "Only a name"],
    ]),
  );
  assert.equal(senderName(id(2), model), "Study");
  assert.equal(senderName(id(3), model), "Only a name", "a display name alone makes a bot of it");
  assert.equal(
    senderName(id(3), setBotCards(model, new Map([[id(3), { name: "Rosie" }]]))),
    "Rosie",
    "a pending name",
  );
  assert.equal(
    senderName(id(8), setBotCards(model, new Map([[id(8), { name: "Den" }]]))),
    "Den",
    "a pending name alone makes a bot of it",
  );
  assert.equal(
    senderName(id(4), model),
    shortId(id(4)),
    "a device with neither is named as before",
  );
});

test("only a name that fell through to the pairing label is the label's", () => {
  let model = withProfile(emptyReading(), 3, "mini");
  model = setBotNames(model, new Map([[id(4), "Study"]]));
  model = withName(model, { row: "device", target: filled(5, 32), name: "Shelf" });
  model = setBotLabels(model, new Map([2, 3, 4, 5].map((byte) => [id(byte), "paired"])));
  assert.deepEqual(
    [2, 3, 4, 5].map((byte) => isLabel(id(byte), model)),
    [true, false, false, false],
    "the label alone, then the handle, the display name, the device's shown name",
  );
  assert.equal(isLabel(id(6), model), false, "no label to fall back on");
  assert.equal(namedBot(id(5), model), "Shelf", "a shown device name is ahead of the label");
  assert.equal(namedBot(id(2), model), "paired");
  assert.equal(namedBot(id(6), model), undefined, "nothing but the id names it");
});

test("a bot with neither name nor profile is drawn by its pairing label in quotes, everywhere a bot is drawn", () => {
  const bots = new Set([id(2), id(3), id(9)]);
  let model = setBotLabels(
    setOwn(emptyReading(), new Set(), bots),
    new Map([
      [id(2), "studio"],
      [id(3), "mini-dev"],
    ]),
  );
  model = withProfile(model, 3, "mini");
  assert.deepEqual(
    [2, 3, 9].map((byte) => shownBot(id(byte), model)),
    ["\u201cstudio\u201d", "mini", shortId(id(9))],
    "the label alone is quoted, a profile's name and a short id are not",
  );
  assert.equal(botName(id(2), model), "studio", "bare, to match and to sort");
  assert.equal(senderName(id(2), model), "\u201cstudio\u201d", "a bot of the device log is a bot");
  assert.equal(senderName(id(9), model), shortId(id(9)));
  const prompted = readMessage(
    messageView({ row: "prompt", sender: 1, to: 2, text: { text: "go" } }),
  ) as Message;
  assert.equal(mention(prompted, model), "@\u201cstudio\u201d");
});

test("a sender's mark takes the bare name, a label with no quotes and a quoted chosen name with its own", () => {
  let model = setBotLabels(
    setOwn(emptyReading(), new Set(), new Set([id(2), id(3)])),
    new Map([[id(2), "studio"]]),
  );
  model = setBotNames(model, new Map([[id(3), "\u201cZed\u201d"]]));
  assert.deepEqual(
    [2, 3, 9].map((byte) => bareSenderName(id(byte), model)),
    ["studio", "\u201cZed\u201d", shortId(id(9))],
  );
  assert.equal(senderOf(id(2), model).markName, "studio");
  assert.equal(senderOf(id(2), model).name, "\u201cstudio\u201d");
});

test("the bots of a list go by the bare name, each with the name drawn", () => {
  const model = setBotLabels(
    withProfile(emptyReading(), 3, "nas"),
    new Map([
      [id(2), "zed"],
      [id(4), "mac10"],
      [id(5), "mac2"],
    ]),
  );
  assert.deepEqual(
    orderedBots([2, 3, 4, 5].map(id), model).map(({ name, shown }) => [name, shown]),
    [
      ["mac2", "\u201cmac2\u201d"],
      ["mac10", "\u201cmac10\u201d"],
      ["nas", "nas"],
      ["zed", "\u201czed\u201d"],
    ],
  );
  assert.deepEqual(orderedBots([], model), []);
});

test("an app of the person's is named by the person, any other device by its own name", () => {
  let model = withName(emptyReading(), {
    row: "person",
    target: filled(1, 32),
    name: "Ada",
    icon: null,
  });
  model = withName(model, { row: "device", target: filled(5, 32), name: "MacBook" });
  assert.equal(senderName(id(5), model), "MacBook", "not yet an own app");
  model = setOwn(model, new Set([id(5), id(6)]), new Set());
  assert.equal(senderName(id(5), model), "Ada");
  assert.equal(senderName(id(6), model), "Ada");
  assert.equal(senderName(id(7), model), shortId(id(7)));
  const nameless = setOwn(emptyReading(), new Set([id(5)]), new Set());
  assert.equal(
    senderName(id(5), nameless),
    shortId(id(5)),
    "an own app with no name of the person's",
  );
});

test("an initial is the first character as it is read, upper-cased, and ? for no name", () => {
  assert.equal(initial(""), "?");
  assert.equal(initial("éa"), "É", "a composed letter");
  assert.equal(initial("éa"), "É", "a letter and its mark are one character");
  const family = "\u{1F468}‍\u{1F469}‍\u{1F466}";
  assert.equal(
    initial(`${family} home`),
    family,
    "never half a surrogate pair or of a joined emoji",
  );
  assert.equal(initial("ßa"), "SS", "as Swift's uppercased()");
  assert.equal(initial("x".repeat(1_000_000)), "X");
});

test("a prompt's mention is the @name of its bot, and nothing else has one", () => {
  const model = withProfile(emptyReading(), BOT, "mini");
  const prompt = message({ row: "prompt", text: { text: "go" }, to: BOT, sender: ALICE });
  assert.equal(mention(prompt, model), "@mini");
  assert.equal(
    mention(message({ row: "prompt", text: { text: "go" } }), model),
    undefined,
    "no bot",
  );
  assert.equal(
    mention(message({ row: "prompt", to: BOT }), model),
    undefined,
    "a prompt that does not read",
  );
  assert.equal(mention(message({ text: { markdown: "x" }, to: BOT }), model), undefined);
});

// MARK: pictures

const AVATAR = filled(48, 8);
const ICON = filled(32, 8);

test("a bot's pictures are its avatar then its profile's icon, and none for the initial", () => {
  let model = withProfile(emptyReading(), 2, "bot2", ICON);
  model = withProfile(model, 3, "bot3");
  assert.deepEqual(botPictures(id(2), model), [ICON], "the icon of the profile");
  assert.deepEqual(botPictures(id(3), model), [], "the initial");
  model = setBotAvatars(
    model,
    new Map([
      [id(2), AVATAR],
      [id(3), filled(64, 8)],
      [id(4), filled(20, 8)],
    ]),
  );
  // An avatar that does not decode gives way to the icon, so both come, the avatar first.
  assert.deepEqual(botPictures(id(2), model), [AVATAR, ICON]);
  assert.equal(botPictures(id(2), model)[0], model.botAvatars.get(id(2)), "the very bytes held");
  assert.deepEqual(botPictures(id(2), model, false), [ICON], "what the form shows after Remove");
  assert.equal(botPictures(id(4), model).length, 1, "an avatar and no profile yet");
});

/** A model with the person's picture, `own` as their apps, and a bot with an icon. */
const personModel = (picture: Uint8Array | undefined, own: number[]): ReadingState => {
  let model = withName(emptyReading(), {
    row: "person",
    target: filled(1, 32),
    name: "Ada",
    icon: picture ?? null,
  });
  model = setOwn(model, new Set(own.map(id)), new Set());
  return withProfile(model, 9, "bot", ICON);
};

test("an app of the person's shows the profile's picture and a bot never does", () => {
  const picture = filled(7, 8);
  const model = personModel(picture, [5, 6]);
  assert.deepEqual(botPictures(id(5), model), [picture]);
  assert.deepEqual(botPictures(id(6), model), [picture]);
  assert.deepEqual(botPictures(id(9), model), [ICON], "a bot keeps its own icon");
  assert.deepEqual(botPictures(id(8), model), [], "neither an own app nor a bot: the initial");
  assert.deepEqual(botPictures(id(5), personModel(undefined, [5])), [], "no picture: the initial");
});

test("an app removed from the devices list shows the initial", () => {
  const model = personModel(filled(7, 8), [5]);
  const gone = setOwn(model, new Set(), new Set());
  assert.deepEqual(botPictures(id(5), gone), []);
  assert.equal(botPictures(id(5), model).length, 1);
});

/** A model with bot 2's profile carrying `card`, and this Mac's old copy of its name and avatar. */
const carded = (card: unknown, pending?: PendingCard): ReadingState => {
  let model = takeProfile(emptyReading(), {
    do: "profile",
    bot: filled(2, 32),
    profile: { name: "handle", icon: ICON, ...(card !== undefined && { card }) },
  });
  model = setBotNames(model, new Map([[id(2), "Old"]]));
  model = setBotAvatars(model, new Map([[id(2), AVATAR]]));
  return pending ? setBotCards(model, new Map([[id(2), pending]])) : model;
};
const MINE = filled(16, 8);

test("a profile's card reaches the model: `true`, or the values it holds", () => {
  const read = (card: unknown) => carded(card).profiles.get(id(2))?.card;
  assert.equal(read(true), true);
  assert.deepEqual(read({}), {});
  assert.deepEqual(read({ name: "Rosie", picture: true, other: 1 }), {
    name: "Rosie",
    picture: true,
  });
  for (const bad of [undefined, false, "x", null])
    assert.equal(read(bad), undefined, JSON.stringify(bad));
  assert.deepEqual(read({ name: 7, picture: false }), {}, "a part of another shape is skipped");
});

test("a bot's name is the pending edit, else its card's, else this Mac's old copy, else its handle", () => {
  const name = (card: unknown, pending?: PendingCard) => botName(id(2), carded(card, pending));
  assert.equal(name(undefined), "Old", "a bot with no card");
  assert.equal(name(true), "Old", "a bot that holds no card yet");
  assert.equal(name({ name: "Card" }), "Card");
  assert.equal(name({}), "handle", "the owner removed it: the old copy is out");
  assert.equal(name({ name: "Card" }, { name: "Rosie" }), "Rosie");
  assert.equal(name({ name: "Card" }, { name: null }), "handle");
  assert.equal(name(true, { name: null }), "handle");
  assert.equal(name({ name: "Card" }, { description: "d" }), "Card", "another field's edit");
});

test("a bot's description is the pending edit, else its card's, else this Mac's old copy", () => {
  const line = (card: unknown, pending?: PendingCard) =>
    botDescription(id(2), carded(card, pending), "Old line");
  assert.equal(line(undefined), "Old line");
  assert.equal(line(true), "Old line");
  assert.equal(line({ description: "Card line" }), "Card line");
  assert.equal(line({}), undefined);
  assert.equal(line({ description: "Card line" }, { description: "New" }), "New");
  assert.equal(line({ description: "Card line" }, { description: null }), undefined);
  assert.equal(botDescription(id(9), emptyReading()), undefined);
});

test("a bot's picture is the pending one, else its profile's icon once it holds a card, else the old avatar then the icon", () => {
  const pictures = (card: unknown, pending?: PendingCard) =>
    botPictures(id(2), carded(card, pending));
  assert.deepEqual(pictures(undefined), [AVATAR, ICON]);
  assert.deepEqual(pictures(true), [AVATAR, ICON]);
  assert.deepEqual(pictures({ picture: true }), [ICON]);
  assert.deepEqual(pictures({}), [ICON], "the old avatar is out");
  assert.deepEqual(pictures({ picture: true }, { picture: MINE }), [MINE]);
  assert.deepEqual(pictures(true, { picture: MINE }), [MINE]);
  assert.deepEqual(pictures({ picture: true }, { picture: null }), [], "the icon is the owner's");
  assert.deepEqual(pictures({}, { picture: null }), [ICON]);
  assert.deepEqual(pictures(true, { picture: null }), [ICON]);
  assert.deepEqual(pictures({ picture: true }, { name: "n" }), [ICON], "another field's edit");
});

test("what the form shows after Remove, and whether a picture of the owner's is drawn", () => {
  const after = (card: unknown, pending?: PendingCard) =>
    botPictures(id(2), carded(card, pending), false);
  assert.deepEqual(after({ picture: true }, { picture: MINE }), []);
  assert.deepEqual(after({ picture: true }), []);
  assert.deepEqual(after({}), [ICON]);
  assert.deepEqual(after(true), [ICON]);
  const mine = (card: unknown, pending?: PendingCard) => ownPicture(id(2), carded(card, pending));
  assert.equal(mine(undefined), true, "the old avatar");
  assert.equal(mine(true), true);
  assert.equal(mine({ picture: true }), true);
  assert.equal(mine({}), false);
  assert.equal(mine({}, { picture: MINE }), true);
  assert.equal(mine({ picture: true }, { picture: null }), false);
  assert.equal(ownPicture(id(9), emptyReading()), false);
});

const devices = (avatars: DevicesState["avatars"]): DevicesState => ({
  rows: [],
  pendingEntry: false,
  removing: [],
  seenTogether: false,
  notes: {},
  avatars,
  cards: {},
});

test("the store learns the avatars from the devices list and keeps them across a reset", async () => {
  const link = fakeLink();
  const store = startReading(link.host, { messages: true });
  link.devices(devices({ [id(2)]: AVATAR }));
  const pictures = () => botPictures(id(2), store.snapshot().reading);
  assert.deepEqual(pictures(), [AVATAR]);
  await taken(link, store, { is: "reset" });
  assert.deepEqual(pictures(), [AVATAR], "kept across a reset as the names are");
  link.devices(devices({}));
  assert.deepEqual(pictures(), []);
  store.stop();
});

// MARK: a thread's words

test("a thread's title is the session's, else the first line of its opening message", () => {
  assert.equal(threadTitle(rooted("fix the tests\nplease")), "fix the tests");
  assert.equal(threadTitle(rooted("\n\nfix it\nplease")), "fix it", "blank lines before it");
  for (const blanks of ["   ", "\t", "\u00a0"])
    assert.equal(threadTitle(rooted(`${blanks}\n\nfix it`)), "fix it", "lines of blanks alone");
  assert.equal(threadTitle(rooted("  \n \n")), "", "blanks and nothing else");
  // A carriage return and a line feed are one grapheme cluster, which is no line feed.
  assert.equal(threadTitle(rooted("one\r\ntwo\nthree")), "one\r\ntwo");
  assert.equal(threadTitle(rooted("")), "");
  assert.equal(threadTitle(rooted("\n\n")), "");
  assert.equal(threadTitle(newThread("key")), "", "no opening message read");
  assert.equal(threadTitle({ ...rooted("one"), sessionTitle: "Own" }), "Own");
});

test("a title as drawn writes a direction override as its number and counts the marks", () => {
  const thread = { ...newThread("key"), sessionTitle: "Fix ‮" };
  assert.equal(shownTitle(thread), "Fix [U+202E]");
  assert.equal(threadTitle(thread), "Fix ‮", "the title itself is as the bot wrote it");
});

test("a message shows its own words, by its body", () => {
  const shown = (row: RowName, text?: unknown) =>
    shownText(message({ row, text, ...(row === "prompt" && { to: BOT }) }));
  assert.equal(shown("text", { markdown: "**a**" }), "**a**");
  assert.equal(shown("piece", { at: 0, markdown: "part" }), "part");
  assert.equal(shown("closing", { texts: ["ans", "wer"] }), "answer");
  assert.equal(shown("prompt", { text: "go" }), "go");
  assert.equal(shown("request", { at: 0, title: "Allow?", request: {} }), "Allow?");
  assert.equal(shown("decision", { answer: { type: "permission", allow: true } }), "Answered");
  assert.equal(shown("outcome", { withdrawn: true, answered: true }), "Withdrawn");
  assert.equal(shown("outcome", { answered: true, markdown: "x" }), "Answered");
  assert.equal(shown("outcome", { markdown: "rewritten" }), "rewritten");
  assert.equal(shown("outcome", {}), "");
  assert.equal(shown("text"), "This message cannot be read on this device.");
  assert.equal(shown("line", { at: 0, title: "Run", status: "pending" }), "Run");
  assert.equal(shown("line-change", { title: "Ran", status: "complete" }), "Ran");
  assert.equal(shown("text", { say: "file", title: "notes.md", markdown: "" }), "notes.md");
  assert.equal(shown("started", {}), "");
});

test("the summary's last time is the newest of the answers and the messages", () => {
  const root: [number, number] = [ALICE, 1];
  const view = (position: number, options: ViewOptions) =>
    messageView({ position, name: position, time: position * 60_000, ...options });
  const answered = [
    view(1, { row: "prompt", sender: ALICE, to: BOT, text: { text: "go" } }),
    view(2, { row: "started", sender: BOT, re: root, text: {} }),
    view(3, {
      row: "closing",
      sender: BOT,
      re: [BOT, 2],
      thread: root,
      text: { texts: ["Done."] },
    }),
  ];
  const threadOf = (state: ReadingState) =>
    state.channels.get(hexOf(CHANNEL, 32))?.threads.get(id(ALICE) + hexOf(1, 16)) as Thread;
  const model = takeViews(emptyReading(), answered);
  const thread = threadOf(model);
  assert.equal(lastTime(thread), thread.lastReply, "the answer landed after every message");
  assert.equal(lastTime(thread), 180_000);
  const typed = view(4, {
    row: "prompt",
    sender: ALICE,
    to: BOT,
    thread: root,
    text: { text: "more" },
  });
  const later = threadOf(takeViews(model, [typed]));
  assert.equal(lastTime(later), 240_000, "a message of a person counts too");
  const utc = { locale: "en-GB", timeZone: "UTC" };
  assert.equal(lastReplyWords(later, utc), "Last reply 00:04");
  assert.equal(lastTime(newThread("key")), undefined);
  assert.equal(lastReplyWords(newThread("key"), utc), undefined);
});

// MARK: times

const UTC = { locale: "en-US", timeZone: "UTC" };
const BRITISH = { locale: "en-GB", timeZone: "UTC" };
/** A moment of UTC; the month counts from 1. */
const at = (day: number, hour = 12, month = 11, year = 2026, minute = 0, second = 0) =>
  Date.UTC(year, month - 1, day, hour, minute, second);

test("the day says Today, Yesterday or the date", () => {
  const now = at(22, 9);
  assert.equal(day(at(22, 0), now, UTC), "Today");
  assert.equal(day(at(21, 23), now, UTC), "Yesterday");
  assert.equal(day(at(20), now, UTC), "Nov 20, 2026");
});

test("a year's change shows the older year", () => {
  const now = at(2, 12, 1);
  assert.equal(day(at(1, 12, 1), now, UTC), "Yesterday");
  assert.equal(day(at(31, 12, 12, 2025), now, UTC), "Dec 31, 2025");
});

test("one separator follows each change of day", () => {
  const times = [at(20, 8), at(20, 9), undefined, at(21, 23), at(22, 0), at(22, 5)];
  assert.deepEqual(dayLabels(times, at(22), UTC), [
    "Nov 20, 2026",
    undefined,
    undefined,
    "Yesterday",
    "Today",
    undefined,
  ]);
  assert.deepEqual(dayLabels([], at(22), UTC), []);
  assert.deepEqual(dayLabels([undefined], at(22), UTC), [undefined]);
});

test("the same messages read Yesterday once the day changes", () => {
  const times = [at(22, 8)];
  assert.deepEqual(dayLabels(times, at(22, 23), UTC), ["Today"]);
  assert.deepEqual(dayLabels(times, at(23, 1), UTC), ["Yesterday"]);
});

test("a day is the time zone's own, also when it is 23 hours long", () => {
  const rome = { locale: "en-GB", timeZone: "Europe/Rome" };
  // 00:30 of 30 March 2026 in Rome; the clocks went forward on the 29th, so 24 hours before it is still the 28th.
  const now = Date.UTC(2026, 2, 29, 22, 30);
  assert.equal(day(Date.UTC(2026, 2, 29, 10), now, rome), "Yesterday");
  assert.equal(day(Date.UTC(2026, 2, 28, 10), now, rome), "28 Mar 2026");
  assert.equal(endedWords(Date.UTC(2026, 2, 29, 10), now, rome), "yesterday 12:00");
  // 23:30 UTC of the 20th is already the 21st at UTC+14.
  const kiritimati = { locale: "en-GB", timeZone: "Pacific/Kiritimati" };
  assert.equal(day(at(20, 23, 11, 2026, 30), at(21, 1), kiritimati), "Today");
  assert.equal(day(at(20, 23, 11, 2026, 30), at(21, 1), BRITISH), "Yesterday");
});

test("in the machine's own zone the day separators ask `Intl` for no part, however many the rows", (t) => {
  const parts = t.mock.method(Intl.DateTimeFormat.prototype, "formatToParts");
  const times = Array.from({ length: 100 }, (_, i) => at(1) + i * 3_600_000);
  assert.equal(dayLabels(times, at(22)).filter((label) => label !== undefined).length >= 4, true);
  assert.equal(parts.mock.callCount(), 0);
});

/** Runs `read` with the machine's time zone set to `zone`, and puts the process's own back. */
function inZone<T>(zone: string, read: () => T): T {
  const held = process.env.TZ;
  process.env.TZ = zone;
  try {
    return read();
  } finally {
    if (held === undefined) Reflect.deleteProperty(process.env, "TZ");
    else process.env.TZ = held;
  }
}

/** The machine's zone against the same zone by name, which `Intl` reads: each day, and the separators seen from several days. */
function sameDays(zone: string, times: readonly (number | undefined)[]): void {
  const dates = times.filter((ms) => ms !== undefined);
  const named = calendar({ timeZone: zone });
  inZone(zone, () => {
    const own = calendar({});
    for (const ms of dates) assert.deepEqual(own(ms), named(ms), `${zone} ${ms}`);
    for (const now of [dates[0], dates[dates.length >> 1], dates.at(-1)] as number[])
      assert.deepEqual(
        dayLabels(times, now),
        dayLabels(times, now, { timeZone: zone }),
        `${zone}, seen at ${now}`,
      );
  });
}

/** The zones whose day is hardest to tell, each with the UTC dates its clocks or its year change at. */
const ZONES: readonly (readonly [zone: string, ...changes: number[]])[] = [
  ["Europe/Rome", at(29, 0, 3), at(25, 0, 10), at(1, 0, 1, 2027)],
  ["America/Havana", at(8, 0, 3), at(1, 0, 11)],
  ["America/Santiago", at(5, 0, 4), at(6, 0, 9)],
  ["America/Goose_Bay", at(7, 0, 11, 2010), at(14, 0, 3, 2010)],
  ["Pacific/Apia", at(30, 0, 12, 2011)],
  ["Australia/Lord_Howe", at(5, 0, 4), at(4, 0, 10)],
  ["Asia/Kathmandu", at(31, 0, 12)],
  ["Pacific/Kiritimati", at(31, 0, 12)],
  ["UTC", at(31, 0, 12)],
];

test("the machine's zone gives the days its name gives, around every change of clock and of year", () => {
  for (const [zone, ...changes] of ZONES)
    for (const change of changes) {
      // Every quarter hour of three days around the change, and the millisecond before each.
      const times = Array.from({ length: 288 }, (_, i) => change + (i - 144) * 900_000);
      sameDays(
        zone,
        times.flatMap((ms) => [ms - 1, ms]),
      );
    }
});

test("the machine's zone gives the days its name gives for times nobody chose, unsorted and missing ones included", () => {
  const next = lcg(701n);
  const past = 193_000; // days from the epoch to the year 2500: a header's time is unsigned
  const times = Array.from({ length: 2_000 }, () =>
    next(10) === 0 ? undefined : next(past) * 86_400_000 + next(86_400_000),
  );
  // The ends of what a header can name, and a time past what a date holds.
  times.push(0, 8.64e15, Number.MAX_SAFE_INTEGER);
  for (const [zone] of ZONES) sameDays(zone, times);
});

test("a clock set back across midnight separates the days again, and a day the zone skipped is not Yesterday", () => {
  // Goose Bay, 7 November 2010: a minute after midnight the clocks went back to the 6th.
  const rows = [
    Date.UTC(2010, 10, 7, 2, 30),
    Date.UTC(2010, 10, 7, 3, 0, 30),
    Date.UTC(2010, 10, 7, 3, 30),
    Date.UTC(2010, 10, 7, 4, 30),
  ];
  inZone("America/Goose_Bay", () => {
    assert.equal(dayLabels(rows, at(22)).filter((label) => label !== undefined).length, 4);
  });
  // Apia went from 29 to 31 December 2011.
  inZone("Pacific/Apia", () => {
    const [before, now] = [Date.UTC(2011, 11, 29, 22), Date.UTC(2011, 11, 30, 22)];
    assert.notEqual(day(before, now), "Yesterday");
    assert.equal(calendar({})(now).day - calendar({})(before).day, 2);
  });
});

test("the hour has two digits where the locale counts in 24 hours", () => {
  const clock = (hour: number, minute: number, locale: string) =>
    time(at(26, hour, 11, 2026, minute), { locale, timeZone: "UTC" });
  assert.equal(clock(0, 34, "en-GB"), "00:34");
  assert.equal(clock(1, 58, "en-GB"), "01:58");
  assert.equal(clock(17, 5, "en-GB"), "17:05");
  assert.equal(clock(1, 53, "en-IT"), "01:53");
});

test("the hour keeps two digits in the twelve-hour clock too", () => {
  const clock = (hour: number, minute: number) => time(at(26, hour, 11, 2026, minute), UTC);
  assert.match(clock(1, 58), /^01:58\sAM$/);
  assert.match(clock(0, 34), /^12:34\sAM$/);
});

test("with no region given, a time is the page's own locale and time zone", () => {
  const own = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
  assert.equal(time(at(26, 1)), own.format(at(26, 1)));
});

test("the time beside a text has no day period, in a clock of twelve hours and of twenty-four", () => {
  const bare = (hour: number, minute: number, region: { locale: string; timeZone: string }) =>
    bareTime(at(26, hour, 11, 2026, minute), region);
  assert.equal(bare(14, 52, UTC), "02:52");
  assert.equal(bare(2, 52, UTC), "02:52");
  assert.equal(bare(0, 34, UTC), "12:34");
  assert.equal(bare(14, 52, { locale: "en-GB", timeZone: "UTC" }), "14:52");
  // A locale that writes the day period before the hour.
  assert.equal(bare(14, 52, { locale: "ko-KR", timeZone: "UTC" }), "02:52");
  assert.equal(bare(14, 52, { locale: "zh-TW", timeZone: "UTC" }), "02:52");
});

test("the date and the time of a message, for a tooltip", () => {
  assert.match(dateTime(at(26, 1, 11, 2026, 58), UTC), /^Nov 26, 2026\b.*\s1:58\sAM$/);
});

test("when a session ended or began to wait: the clock, after `yesterday` or the day and month past today", () => {
  const now = at(22);
  const words = (ms: number) => endedWords(ms, now, BRITISH);
  assert.equal(words(now), "12:00");
  assert.equal(words(at(22, 0)), "00:00");
  assert.equal(words(now - 30_000), "11:59");
  assert.equal(words(at(21, 23, 11, 2026, 59, 59)), "yesterday 23:59");
  assert.equal(words(at(21, 0)), "yesterday 00:00");
  assert.equal(words(at(20, 23, 11, 2026, 59)), "20 Nov 23:59");
  assert.equal(words(at(1, 8)), "1 Nov 08:00");
  assert.equal(words(now + 3 * 86_400_000), "12:00", "the bot's clock runs ahead: as now");
});

test("an end shows the year only when it is not the current one", () => {
  const january = at(2, 9, 1);
  assert.equal(endedWords(at(3, 9, 12, 2025), at(22), BRITISH), "3 Dec 2025 09:00");
  assert.equal(endedWords(january, at(22), BRITISH), "2 Jan 09:00");
  const newYear = at(1, 0, 1, 2027, 30);
  assert.equal(endedWords(at(31, 23, 12), newYear, BRITISH), "yesterday 23:00");
  assert.equal(endedWords(january, newYear, BRITISH), "2 Jan 2026 09:00");
});

test("the run line says a scheduled task started, at the app's time", () => {
  const night = Date.UTC(2025, 10, 24, 22, 49);
  const italian = { locale: "it-IT", timeZone: "UTC" };
  assert.equal(runLine(night, italian), "Scheduled task started at 22:49");
  assert.equal(
    runLine(night, { locale: "it-IT", timeZone: "Europe/Rome" }),
    "Scheduled task started at 23:49",
  );
  assert.equal(runLine(night, italian), `Scheduled task started at ${time(night, italian)}`);
  assert.equal(worked("9s"), "worked for 9s", "beside a time");
  assert.equal(worked("9s", true), "Worked for 9s", "as a line of its own");
});

test("a time no date can hold is written, never thrown", () => {
  // A header's time is a u64 up to 2^53 - 1; a date ends at 8.64e15.
  for (const far of [Number.MAX_SAFE_INTEGER, 1e300, -1e300]) {
    for (const words of [
      time(far, BRITISH),
      dateTime(far, BRITISH),
      day(far, at(22), BRITISH),
      day(at(22), far, BRITISH),
      endedWords(far, at(22), BRITISH),
      runLine(far, BRITISH),
    ])
      assert.equal(typeof words, "string");
    assert.equal(dayLabels([far, at(22)], at(22), BRITISH).length, 2);
  }
});

// MARK: words

test("the time a line has run is counted as the terminal counts it", () => {
  assert.deepEqual([-3000, 12_900, 59_999, 60_000, 65_000, 3_600_000, 3_725_000].map(elapsed), [
    "0s",
    "12s",
    "59s",
    "1m 00s",
    "1m 05s",
    "1h 00m",
    "1h 02m",
  ]);
  assert.equal(runningWords(1000, 66_000), "Running · 1m 05s");
  assert.equal(runningWords(0, 5000), "Running · 5s", "a start at zero is a start");
  assert.equal(runningWords(undefined, 5000), "Running");
});

test("the counts and states of a session in words", () => {
  assert.equal(repliesWords(0), "0 replies");
  assert.equal(repliesWords(1), "1 reply");
  assert.equal(repliesWords(2), "2 replies");
  assert.equal(dividerWords(0), undefined);
  assert.equal(dividerWords(1), "1 reply");
  assert.equal(unreadableWords(1), "This message cannot be read on this device.");
  assert.equal(unreadableWords(12), "12 messages cannot be read on this device.");
  assert.deepEqual((["idle", "running", "waiting"] as const).map(stateWords), [
    "Idle",
    "Running",
    "Waiting for you",
  ]);
  assert.deepEqual((["idle", "running", "waiting"] as const).map(statePill), [
    undefined,
    "Running",
    "Waiting for you",
  ]);
  assert.equal(activityWords("idle", 3), undefined);
  assert.equal(activityWords("running", 0), "Working…");
  assert.equal(activityWords("running", 1), "Working · 1 task running");
  assert.equal(activityWords("running", 3), "Working · 3 tasks running");
  assert.equal(activityWords("waiting", 3), "Waiting for you");
});

test("a typed agent's task is named by its type and its task, any other by the task or the line's title, as prose", () => {
  const fields = { title: "Run \u202Emake", status: "in_progress", task: true } as const;
  const line = { ...fields, message: false, calls: 0 };
  assert.deepEqual(taskWords(line), { name: "Run [U+202E]make" });
  assert.deepEqual(taskWords({ ...line, agent: "look" }), { name: "look" });
  assert.deepEqual(taskWords({ ...line, agent: "look\u202E", agentType: "Explore\u202E" }), {
    name: "Explore[U+202E]",
    task: "look[U+202E]",
  });
  // A type with no task is a step of the daemon's own, which keeps its title.
  assert.deepEqual(taskWords({ ...line, agentType: "Explore" }), { name: "Run [U+202E]make" });
});

test("a held message names the busy session by its title, when this page holds its thread", () => {
  const words = "Another session is working in this folder";
  const root: [number, number] = [ALICE, 1];
  const prompt = messageView({
    row: "prompt",
    sender: ALICE,
    name: 1,
    to: BOT,
    text: { text: "build" },
  });
  const model = takeViews(emptyReading(), [prompt]);
  const channel = hexOf(CHANNEL, 32);
  const key = id(root[0]) + hexOf(root[1], 16);
  assert.equal(busy({ channel, key }, model), `${words}: build`);
  assert.equal(busy(undefined, model), `${words}.`);
  assert.equal(busy({ channel, key: "abcd" }, model), `${words}.`, "a thread not held");
  assert.equal(busy({ channel: id(9), key }, model), `${words}.`, "a channel not held");
  const blank = takeViews(emptyReading(), [
    messageView({ row: "prompt", sender: ALICE, name: 1, to: BOT, text: { text: "" } }),
  ]);
  assert.equal(busy({ channel, key }, blank), `${words}.`, "a thread with no words to name it");
  // As a whole sentence, for words that go on after it (#682): a title that ends its own takes no second mark.
  const sentence = (text: string) => {
    const views = [messageView({ row: "prompt", sender: ALICE, name: 1, to: BOT, text: { text } })];
    return busySentence({ channel, key }, takeViews(emptyReading(), views));
  };
  assert.equal(sentence("build"), `${words}: build.`);
  for (const title of ["Fix it.", "Why does it fail?", "Ship it!", "Wait…"])
    assert.equal(sentence(title), `${words}: ${title}`);
  assert.equal(sentence("Why does it fail? "), `${words}: Why does it fail?`, "a blank after it");
  assert.equal(sentence("build "), `${words}: build.`, "a blank and no mark");
  assert.equal(sentence("v2.1"), `${words}: v2.1.`, "a mark inside it");
  assert.equal(busySentence(undefined, model), `${words}.`);
});
