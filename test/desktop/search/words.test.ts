/** The words of the field and its dropdown (design 2.2 to 2.4, which fixes them) and the scopes of where the window stands. Synthetic content. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  emptyReading,
  setBotLabels,
  setBotNames,
  setOwn,
} from "../../../app/pages/shared/reading/reading.ts";
import type { Scope, SearchState } from "../../../app/pages/shell/search/model.ts";
import { placeOf, sameScope } from "../../../app/pages/shell/search/scope.ts";
import {
  CLOSE_SEARCH,
  chipWords,
  dateChipWords,
  dateTitle,
  emptyWords,
  fromChipWords,
  fromWords,
  placeWords,
  RESULTS_BACK,
  resultsForWords,
  SEARCHING_OLDER,
  STOPPED,
  scopeRowWords,
  searchedWords,
  senderBots,
  senderChoices,
  showAllWords,
  statusWords,
  topMatchesWords,
  unreadableChannelsWords,
  unsearchedWords,
} from "../../../app/pages/shell/search/words.ts";
import { A, ALICE, nameOf } from "./rig.ts";

const names = (_: string) => "#dev";
const thread: Scope = { is: "thread", channel: A, root: { device: ALICE, name: nameOf(4) } };
const channel: Scope = { is: "channel", channel: A };
const everywhere: Scope = { is: "everywhere" };

test("the scope rows, the labels and the last row say what the design says", () => {
  assert.equal(scopeRowWords(everywhere, "ne", names), "Search everywhere for: ne");
  assert.equal(scopeRowWords(channel, "ne", names), "Search in #dev for: ne");
  assert.equal(scopeRowWords(thread, "ne", names), "Search in this thread for: ne");
  assert.equal(topMatchesWords(channel, names), "Top matches in #dev, newest first");
  assert.equal(topMatchesWords(everywhere, names), "Top matches everywhere, newest first");
  assert.equal(showAllWords(7, everywhere, names), "Show all 7 results everywhere");
  assert.equal(showAllWords(1, thread, names), "Show all 1 result in this thread");
  assert.equal(emptyWords("ne", channel, names), "No message says “ne” in #dev.");
  assert.equal(STOPPED, "The search stopped because the history changed. Search again.");
});

test("the chip says in the channel and in this thread", () => {
  assert.equal(chipWords(channel, names), "in: #dev");
  assert.equal(chipWords(thread, names), "in this thread");
  assert.equal(chipWords(everywhere, names), "everywhere");
});

test("a result says thread in before its channel only when it is in a thread", () => {
  assert.equal(placeWords({ thread: undefined }, "#dev"), "#dev");
  assert.equal(placeWords({ thread: "ab" }, "#dev"), "Thread in #dev");
});

test("the scopes of the place are the channel shown then the thread open", () => {
  const key = ALICE + nameOf(4);
  assert.deepEqual(placeOf(A, { channel: A, root: key }), [channel, thread]);
  assert.deepEqual(placeOf(undefined, undefined), [], "the board shows no channel");
  assert.deepEqual(
    placeOf(undefined, { channel: A, root: key }),
    [thread],
    "a thread open on the board is still offered",
  );
  assert.deepEqual(
    placeOf(A, { channel: A, root: "not a message" }),
    [channel],
    "a key that names no message adds no scope",
  );
});

test("two scopes are the same when they look in the same place", () => {
  assert.equal(sameScope(everywhere, { is: "everywhere" }), true);
  assert.equal(sameScope(channel, { is: "channel", channel: A }), true);
  assert.equal(sameScope(channel, { is: "channel", channel: "0b".repeat(32) }), false);
  assert.equal(sameScope(channel, everywhere), false);
  assert.equal(sameScope(thread, { ...thread }), true);
  assert.equal(sameScope(thread, { ...thread, root: { device: ALICE, name: nameOf(5) } }), false);
  assert.equal(sameScope(thread, channel), false);
});

test("the status line says Searching… while a run is on its way, and nothing for a search that is not open", () => {
  const status = (state: SearchState) => statusWords({ state, query: "ne", scope: channel }, names);
  for (const state of ["waiting", "listing", "running"] as const)
    assert.equal(status(state), "Searching…", state);
  assert.equal(status("idle"), undefined);
  assert.equal(status("stopped"), STOPPED);
  assert.equal(status("done"), "No message says “ne” in #dev.");
});

test("the full list says what the design says", () => {
  assert.equal(resultsForWords("needle"), "Results for: needle");
  assert.equal(RESULTS_BACK, "← Results");
  assert.equal(CLOSE_SEARCH, "Close the search");
  assert.equal(SEARCHING_OLDER, "Searching older messages…");
  assert.equal(searchedWords(0), "Searched all messages · 0 results");
  assert.equal(searchedWords(1), "Searched all messages · 1 result");
  assert.equal(searchedWords(12), "Searched all messages · 12 results");
  assert.equal(unsearchedWords(1), "1 message could not be searched");
  assert.equal(unsearchedWords(3), "3 messages could not be searched");
  assert.equal(unreadableChannelsWords(1), "1 channel could not be searched");
  assert.equal(unreadableChannelsWords(2), "2 channels could not be searched");
});

test("the From menu's entries are told apart by their senders: bots that share a name, or take one of the menu's own, are each an entry and each is the chip's word", () => {
  const own = new Set([ALICE]);
  const twin1 = "03".repeat(32);
  const twin2 = "04".repeat(32);
  const you = "05".repeat(32);
  const anyone = "06".repeat(32);
  const bots = [
    { id: twin1, name: "twin" },
    { id: twin2, name: "twin" },
    { id: you, name: "You" },
    { id: anyone, name: "Anyone" },
  ];
  const choices = senderChoices(own, bots);
  assert.deepEqual(
    choices.map((choice) => choice.label),
    ["Anyone", "You", "twin", "twin", "You", "Anyone"],
  );
  assert.equal(
    new Set(choices.map((choice) => choice.key)).size,
    choices.length,
    "no two share a key",
  );
  assert.deepEqual(
    choices.map((choice) => choice.ids),
    [[], [ALICE], [twin1], [twin2], [you], [anyone]],
  );
  assert.deepEqual(
    senderChoices(new Set(), []).map((choice) => choice.label),
    ["Anyone"],
    "no own device, no You",
  );
  // The chip says what the entry of the run's senders says, by the ids and never by the label.
  assert.equal(fromWords([twin2], own, bots), "twin");
  assert.equal(fromWords([you], own, bots), "You");
  assert.equal(fromWords([anyone], own, bots), "Anyone");
  assert.equal(fromWords([ALICE], own, bots), "You");
});

test("the From menu lists the person's bots by name, numbers as numbers, the id breaking a tie", () => {
  const ids = [1, 2, 3, 4].map((byte) => `0${byte}`.repeat(32));
  const [ten, two, later, earlier] = ids as [string, string, string, string];
  const reading = setBotNames(
    setOwn(emptyReading(), new Set(), new Set([ten, later, two, earlier])),
    new Map([
      [ten, "mac10"],
      [two, "mac2"],
      [later, "mac02"],
      [earlier, "Mac10"],
    ]),
  );
  assert.deepEqual(
    senderBots(reading).map((bot) => [bot.name, bot.id]),
    // `mac02` and `mac2` are one name to the order, so their ids settle it.
    [
      ["mac2", two],
      ["mac02", later],
      ["mac10", ten],
      ["Mac10", earlier],
    ],
  );
});

test("the From menu names a bot known only by its pairing label in quotes, in the place its bare name has", () => {
  const ids = [1, 2, 3].map((byte) => `0${byte}`.repeat(32));
  const [first, second, third] = ids as [string, string, string];
  const reading = setBotLabels(
    setBotNames(
      setOwn(emptyReading(), new Set(), new Set(ids)),
      new Map([
        [first, "a"],
        [third, "c"],
      ]),
    ),
    new Map([[second, "b-label"]]),
  );
  assert.deepEqual(
    senderBots(reading).map((bot) => bot.name),
    ["a", "\u201cb-label\u201d", "c"],
  );
});

test("the From chip says Anyone, You or the bot's name, and the Date chip its choice", () => {
  const own = new Set([ALICE, "05".repeat(32)]);
  const bots = [
    { id: "03".repeat(32), name: "mini" },
    { id: "04".repeat(32), name: "studio" },
  ];
  assert.equal(fromWords([], own, bots), "Anyone");
  assert.equal(fromWords(["05".repeat(32), ALICE], own, bots), "You", "the order does not matter");
  assert.equal(
    fromWords([ALICE], own, bots),
    "Anyone",
    "one of the person's two devices is no `You`",
  );
  assert.equal(fromWords([bots[1]?.id as string], own, bots), "studio");
  assert.equal(
    fromWords(["09".repeat(32)], own, bots),
    "Anyone",
    "a sender the menu does not list",
  );
  assert.equal(
    fromWords(["09".repeat(32), ALICE], own, bots),
    "Anyone",
    "as many senders as the person has devices, not theirs",
  );
  assert.equal(
    fromWords([], new Set(), bots),
    "Anyone",
    "no device of the person's own: nobody is You",
  );
  assert.equal(fromChipWords("You"), "From: You");
  assert.equal(dateChipWords("week"), "Date: Last 7 days");
  assert.equal(dateChipWords("any"), "Date: Any");
  assert.deepEqual((["any", "week", "month"] as const).map(dateTitle), [
    "Any",
    "Last 7 days",
    "Last 30 days",
  ]);
});
