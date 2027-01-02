/**
 * What the full list of the search holds apart from the run (design 2.3 to 2.5, 3; U4's rules, ported from `SearchResultsModelTests`): when the list is on screen, `← Results`,
 * the opening a result asks for, the filters of the From and Date chips and the choices of the Date chip. The run is the real store over a stand-in link. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createField } from "../../../app/pages/shell/search/field.ts";
import { createSearch, type SearchResult } from "../../../app/pages/shell/search/model.ts";
import {
  createResults,
  DATE_CHOICES,
  dateChoiceOf,
  sameSenders,
  sinceOf,
} from "../../../app/pages/shell/search/results.ts";
import {
  A,
  ALICE,
  batch,
  FakeHost,
  fakeReading,
  hit,
  ManualClock,
  nameOf,
  settle,
  until,
} from "./rig.ts";

const IN_A = { is: "channel", channel: A } as const;
const EVERYWHERE = { is: "everywhere" } as const;
const BOT: string = "03".repeat(32);

function make() {
  const host = new FakeHost();
  const reading = fakeReading();
  const search = createSearch({
    host,
    reading,
    now: () => 1000,
  });
  const top = createField(search, { clock: new ManualClock() });
  // The filters of the list's chips restart the run through the top bar's field, the only one with a list of the centre column.
  const results = createResults(search, top.refilter);
  const r = () => results.snapshot();
  return { host, reading, search, top, results, r };
}

const result = (position: number, over: Partial<SearchResult> = {}): SearchResult => ({
  position,
  key: ALICE + nameOf(position),
  sender: ALICE,
  name: nameOf(position),
  channel: A,
  row: "prompt",
  time: 1_700_000_000_000,
  snippet: "needle",
  ...over,
});

// the list and `← Results`

test("the list is on screen from Return until the search closes", () => {
  const { search, results, r } = make();
  assert.equal(r().isListed, false);
  search.start("needle", EVERYWHERE);
  assert.equal(r().isListed, false, "typing starts a run: the list waits for Return");
  results.showList();
  assert.equal(r().isListed, true);
  search.close();
  assert.equal(r().isListed, false, "closing the search takes the list away");
});

test("a list shown in one search is not shown by the next", () => {
  const { search, results, r } = make();
  search.start("needle", EVERYWHERE);
  results.showList();
  search.close();
  search.start("other", EVERYWHERE);
  assert.equal(r().isListed, false, "the next search starts with the dropdown only");
  assert.equal(r().canReturn, false);
});

test("an opening leaves the list and `← Results` brings it back as it was", () => {
  const { search, results, r } = make();
  search.start("needle", IN_A, { from: [], since: 5 });
  results.showList();
  results.listTop = 41;
  assert.equal(r().canReturn, false, "the list is on screen: nothing to go back to");
  results.open(result(7));
  assert.equal(r().isListed, false);
  assert.equal(r().canReturn, true);
  results.back();
  assert.equal(r().isListed, true);
  assert.equal(r().canReturn, false);
  assert.equal(results.listTop, 41, "the same scroll");
  assert.deepEqual(search.snapshot().scope, IN_A, "the same scope");
  assert.equal(search.snapshot().filters.since, 5, "the same filters");
});

test("an opening from the dropdown alone has a list to go back to", () => {
  const { search, results, r } = make();
  search.start("needle", EVERYWHERE);
  results.open(result(7));
  assert.equal(r().canReturn, true);
  results.back();
  assert.equal(r().isListed, true, "the run that goes is the list");
});

test("leaving the list for a channel of the sidebar keeps it behind `← Results`", () => {
  const { search, results, r } = make();
  search.start("needle", EVERYWHERE);
  results.showList();
  results.leaveList();
  assert.equal(r().isListed, false);
  assert.equal(r().canReturn, true);
  results.leaveList();
  assert.equal(r().canReturn, true, "leaving what is not on screen changes nothing");
});

test("nothing stands behind `← Results` once the search is closed or when the list was never shown", () => {
  const { search, results, r } = make();
  search.start("needle", EVERYWHERE);
  results.leaveList();
  assert.equal(r().canReturn, false, "the list was never shown");
  results.showList();
  results.open(result(7));
  assert.equal(r().canReturn, true);
  search.close();
  assert.equal(r().canReturn, false, "the one field of the snapshot that moved is the way back");
  results.back();
  assert.equal(r().isListed, false, "a closed search has no list to bring back");
});

test("`← Results` shows nothing in a search whose list was never shown or was left by the panel", () => {
  const { search, results, r } = make();
  search.start("needle", EVERYWHERE);
  results.back();
  assert.equal(r().isListed, false, "a search that never listed has no list to bring back");
  results.showList(true);
  results.open(result(7));
  results.back();
  assert.deepEqual([r().isListed, r().isListedInPanel], [false, false]);
});

test("the panel's list is the search's alone: a later search opening a result from its dropdown has `← Results`", () => {
  const { search, results, r } = make();
  search.start("needle", EVERYWHERE);
  results.showList(true);
  search.close();
  search.start("other", EVERYWHERE);
  results.open(result(7));
  assert.equal(r().isListedInPanel, false);
  assert.equal(r().canReturn, true, "the flag of the first search does not outlive it");
  results.back();
  assert.deepEqual([r().isListed, r().isListedInPanel], [true, false]);
});

test("the panel's list is also the panel's when the search shows the centre list again in the same search", () => {
  const { search, results, r } = make();
  search.start("needle", EVERYWHERE);
  results.showList(true);
  results.showList(false);
  assert.deepEqual([r().isListed, r().isListedInPanel], [true, false]);
  results.open(result(7));
  assert.equal(r().canReturn, true);
});

test("the thread's search ending takes the panel's list away, and not the centre column's", () => {
  const { search, results, r } = make();
  search.start("needle", EVERYWHERE);
  results.showList(true);
  results.leavePanel();
  assert.deepEqual([r().isListed, r().isListedInPanel, r().canReturn], [false, false, false]);
  assert.equal(search.snapshot().isOpen, true, "the search itself is not closed here");
  results.showList();
  results.leavePanel();
  assert.equal(r().isListed, true, "the centre column's list stays");
});

test("showing the list again starts it at the top", () => {
  const { search, results } = make();
  search.start("needle", EVERYWHERE);
  results.showList();
  results.listTop = 41;
  results.showList();
  assert.equal(results.listTop, undefined);
});

test("a list of the thread panel is no list of the centre column, and has no `← Results`", () => {
  const { search, results, r } = make();
  search.start("needle", EVERYWHERE);
  results.showList(true);
  assert.deepEqual([r().isListed, r().isListedInPanel], [false, true]);
  results.leaveList();
  assert.equal(
    r().isListedInPanel,
    true,
    "the centre column leaving changes nothing for the panel",
  );
  results.open(result(7));
  assert.equal(r().isListedInPanel, false);
  assert.equal(r().canReturn, false, "the panel's list is shown again by Return in its field");
  results.showList();
  assert.deepEqual([r().isListed, r().isListedInPanel], [true, false]);
});

test("a change of the list, of the search or of an opening tells the readers, and a snapshot holds until then", () => {
  const { search, results, r } = make();
  let told = 0;
  const off = results.subscribe(() => told++);
  const first = r();
  assert.equal(r(), first, "the same snapshot while nothing changed");
  search.start("needle", EVERYWHERE);
  assert.equal(told, 1, "the search starting");
  assert.equal(r(), first, "a run that moves nothing the list holds leaves the snapshot as it was");
  results.showList();
  assert.notEqual(r(), first);
  results.open(result(7));
  assert.equal(told, 3);
  off();
  results.back();
  assert.equal(told, 3, "a reader that left is not told");
});

test("a batch of the run tells the readers but leaves the snapshot, so that the window does not draw again for it", async () => {
  const { host, reading, search, results, r } = make();
  let told = 0;
  results.subscribe(() => told++);
  search.start("needle", EVERYWHERE);
  results.showList();
  await until("the first batch is asked", () => host.opens.length > 0);
  const listed = r();
  const before = told;
  reading.found(batch(host.opens[0]?.run ?? 0, [hit(3), hit(2), hit(1)]));
  await until("the batch shows", () => search.snapshot().results.length === 3);
  assert.ok(told > before, "its readers are told at each change of the search");
  assert.equal(r(), listed, "and the snapshot is the same object");
  results.leaveList();
  assert.notEqual(r(), listed, "a change the window shows is a new one");
});

test("the full list looks in the older threads too: the run it is asked over, and each one a filter or a refinement starts under it [local copy design 8]", async () => {
  for (const inPanel of [false, true]) {
    const { host, reading, search, results } = make();
    const older = () => host.opens.map((open) => open.older);
    search.start("needle", EVERYWHERE);
    await settle();
    reading.found(batch(1000, [hit(3)], { left: "older" }));
    await settle();
    assert.deepEqual(older(), [false], "typing looks in the device's copy alone");
    assert.equal(search.snapshot().state, "done");
    results.showList(inPanel);
    await settle();
    assert.deepEqual(older(), [false, true]);
    assert.equal(search.snapshot().state, "running");
    search.start("needles", EVERYWHERE);
    await settle();
    reading.found(batch(1001, [], { left: "older" }));
    await settle();
    assert.deepEqual(older().at(-1), true, "the run under the list goes on by itself");
    assert.equal(search.snapshot().state, "running");
  }
});

test("a run typed while the list waits behind `← Results` looks in the older threads once the list is back", async () => {
  const { host, reading, search, results } = make();
  search.start("needle", EVERYWHERE);
  results.showList();
  results.leaveList();
  search.start("needles", EVERYWHERE);
  await settle();
  reading.found(batch(1001, [], { left: "older" }));
  await settle();
  assert.equal(search.snapshot().state, "done");
  results.back();
  await settle();
  assert.equal(host.opens.at(-1)?.older, true);
  assert.equal(search.snapshot().state, "running");
});

test("a run that starts has its own number, which the list reads to start at its top", () => {
  const { search } = make();
  assert.equal(search.snapshot().run, 0, "none yet");
  search.start("needle", EVERYWHERE);
  const first = search.snapshot().run;
  search.start("needle", EVERYWHERE, { from: [BOT] });
  const second = search.snapshot().run;
  assert.ok(second > first, "a new filter is a new run");
  search.start("needles", EVERYWHERE, { from: [BOT] });
  assert.ok(search.snapshot().run > second, "a refinement is a new run");
});

test("the list's filters go through the field: the other field leaves and does not keep a row over a run that is no longer its own", async () => {
  const { host, search, top, results } = make();
  const thread = createField(search, { scoped: true, clock: new ManualClock() });
  top.other = thread;
  thread.other = top;
  let left = 0;
  thread.onLeave = () => left++;
  thread.setChip({ is: "thread", channel: A, root: { device: ALICE, name: nameOf(4) } });
  search.start("needle", EVERYWHERE);
  await until("the first run", () => host.runs.length === 1);
  results.pickFrom([ALICE]);
  await until("the second run", () => host.runs.length === 2);
  assert.equal(left, 1, "starting the run is the field's, which makes the other leave");
});

test("the search of the other field takes the list away: the list's scope chip belongs to the field that owns the run", async () => {
  const { search, results, r } = make();
  const top = createField(search, { clock: new ManualClock() });
  const thread = createField(search, { scoped: true, clock: new ManualClock() });
  top.other = thread;
  thread.other = top;
  top.showFullList = () => results.showList();
  top.setText("needle");
  top.returnPressed();
  await until("the run started", () => search.snapshot().isOpen);
  assert.equal(r().isListed, true);
  thread.setChip({ is: "thread", channel: A, root: { device: ALICE, name: nameOf(4) } });
  thread.setText("other");
  thread.returnPressed();
  await until("the thread's run started", () => search.snapshot().query === "other");
  assert.equal(r().isListed, false, "the top field left and its list went");
  assert.equal(r().canReturn, false);
});

// the opening

test("an opening carries the query of the run, and the latest one is the one that counts", () => {
  const { search, results, r } = make();
  search.start("needle", EVERYWHERE);
  results.open(result(7));
  const first = r().opening;
  assert.equal(first?.query, "needle");
  assert.equal(first?.result.position, 7);
  results.took(first as NonNullable<typeof first>);
  assert.equal(r().opening, undefined, "the window took it");
  results.open(result(7));
  const second = r().opening as NonNullable<ReturnType<typeof r>["opening"]>;
  assert.notDeepEqual(first, second, "the same message opened twice is two openings");
  results.open(result(9));
  results.took(second);
  assert.equal(
    r().opening?.result.position,
    9,
    "an opening that was replaced is not taken for the new one",
  );
  assert.equal(results.isLatest(second), false);
  assert.equal(results.isLatest(r().opening as NonNullable<typeof second>), true);
});

// the filters

test("new filters start the run again with the same query and scope, and the ones it has start nothing", async () => {
  const { host, search, results } = make();
  search.start("needle", IN_A);
  await until("the first run", () => host.runs.length === 1);
  results.listTop = 9;
  results.apply({ from: [ALICE] });
  await until("the second run", () => host.runs.length === 2);
  assert.deepEqual(host.runs[1], { scope: IN_A, from: [ALICE] });
  assert.equal(search.snapshot().query, "needle");
  assert.equal(search.snapshot().results.length, 0);
  assert.equal(results.listTop, undefined, "the new list starts at its top");
  results.apply({ from: [ALICE] });
  await settle();
  assert.equal(host.runs.length, 2, "the filters the run already has start nothing");
  assert.equal(
    sameSenders([ALICE, BOT], [BOT, ALICE]),
    true,
    "the order of the senders does not matter",
  );
});

test("the From choice keeps the date and the Date choice keeps the senders", async () => {
  const { host, search, results } = make();
  search.start("needle", EVERYWHERE, { from: [ALICE], since: 1_000_000 });
  await until("the first run", () => host.runs.length === 1);
  results.pickFrom([BOT]);
  await until("the second run", () => host.runs.length === 2);
  assert.deepEqual(host.runs[1], { scope: EVERYWHERE, from: [BOT], since: 1_000_000 });
  results.pickDate("any");
  await until("the third run", () => host.runs.length === 3);
  assert.deepEqual(host.runs[2], { scope: EVERYWHERE, from: [BOT] });
  results.pickFrom([]);
  await until("the fourth run", () => host.runs.length === 4);
  assert.deepEqual(host.runs[3], { scope: EVERYWHERE, from: [] });
});

test("picking the checked Date choice restarts nothing, however long after it was made", async () => {
  const { host, search, results } = make();
  search.start("needle", EVERYWHERE);
  await until("the first run", () => host.runs.length === 1);
  const picked = 1_700_000_000_000;
  results.pickDate("week", picked);
  await until("the week's run", () => host.runs.length === 2);
  assert.equal(host.runs[1]?.since, picked - 7 * 86_400_000);
  results.pickDate("week", picked + 3 * 86_400_000);
  results.pickDate("week", picked + 100);
  await settle();
  assert.equal(
    host.runs.length,
    2,
    "the choice made counts from the time of the click, not from the time it was drawn",
  );
  results.pickDate("month", picked + 100);
  await until("the month's run", () => host.runs.length === 3);
  assert.equal(host.runs[2]?.since, picked + 100 - 30 * 86_400_000);
});

test("the scope chip's cross widens the list to everywhere with the same filters, and the close button closes the search", async () => {
  const { search } = make();
  const field = createField(search, { clock: new ManualClock() });
  field.setText("needle");
  search.start("needle", IN_A, { from: [], since: 5 });
  field.widen();
  assert.deepEqual(search.snapshot().scope, EVERYWHERE);
  assert.equal(search.snapshot().filters.since, 5);
  assert.equal(search.snapshot().query, "needle");
  field.closeSearch();
  assert.equal(search.snapshot().isOpen, false, "the close button closes the search");
  assert.equal(field.snapshot().text, "");
});

test("the Date choices keep the last 7 or 30 days and are read back from the filters, a day later too", () => {
  const now = 1_700_000_000_000;
  assert.equal(sinceOf("any", now), undefined);
  assert.equal(sinceOf("week", now), now - 7 * 86_400_000);
  assert.equal(sinceOf("month", now), now - 30 * 86_400_000);
  for (const choice of DATE_CHOICES) {
    const since = sinceOf(choice, now);
    const filters = { from: [], ...(since !== undefined && { since }) };
    assert.equal(dateChoiceOf(filters, now), choice);
    assert.equal(
      dateChoiceOf(filters, now + 86_400_000),
      choice,
      "a day later it is still the choice made",
    );
  }
  assert.deepEqual(DATE_CHOICES, ["any", "week", "month"]);
});
