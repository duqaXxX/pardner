/**
 * The thread's own search (design 2.6 and 8, U5; ported from `ThreadSearchTests`): the field of the thread panel is a field of one scope over the one store the top bar's field
 * uses, the list it asks for is the panel's, the field that starts a run makes the other leave, and the thread's search ends when its thread does. The run is the real store over a
 * stand-in link; the waits are clocks the test fires. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMainSearch } from "../../../desktop/pages/shell/search/main.ts";
import type { Scope, SearchResult } from "../../../desktop/pages/shell/search/model.ts";
import { A, ALICE, FakeHost, fakeReading, ManualClock, nameOf, until } from "./rig.ts";

const EVERYWHERE: Scope = { is: "everywhere" };
const IN_A: Scope = { is: "channel", channel: A };
const ROOT = { device: "03".repeat(32), name: nameOf(4) };
const IN_THREAD: Scope = { is: "thread", channel: A, root: ROOT };
const OTHER_ROOT = { device: "03".repeat(32), name: nameOf(9) };
const IN_OTHER_THREAD: Scope = { is: "thread", channel: A, root: OTHER_ROOT };

function make() {
  const host = new FakeHost();
  const reading = fakeReading();
  const waits = new ManualClock();
  const main = createMainSearch(
    { host, reading, clock: new ManualClock(), now: () => 1000 },
    waits,
  );
  const { search, field: top, thread, results } = main;
  const r = () => results.snapshot();
  const s = () => search.snapshot();
  /** Types `text` in `field` and presses Return, which does not wait for the 250 ms. */
  const ask = (field: typeof top, text: string) => {
    field.setText(text);
    assert.equal(field.returnPressed(), true);
  };
  return { host, reading, waits, main, search, top, thread, results, r, s, ask };
}

const result = (position: number): SearchResult => ({
  position,
  key: ALICE + nameOf(position),
  sender: ALICE,
  name: nameOf(position),
  channel: A,
  thread: `${ROOT.device}${ROOT.name}`,
  kind: 2,
  time: 1_700_000_000_000,
  snippet: "needle",
});

// a field of one scope

test("the thread's field offers its own scope alone and no scope row to pick", () => {
  const { top, thread } = make();
  assert.equal(thread.snapshot().isOpen, false, "closed until the magnifier");
  thread.open(IN_THREAD);
  assert.equal(thread.snapshot().isOpen, true);
  assert.deepEqual(thread.field.snapshot().chip, IN_THREAD, "the chip is the thread");
  assert.deepEqual(thread.field.snapshot().scopes, [IN_THREAD], "no everywhere, no channel");
  top.setPlace([IN_A, IN_THREAD]);
  thread.field.setPlace([IN_A, IN_THREAD]);
  assert.deepEqual(
    thread.field.snapshot().scopes,
    [IN_THREAD],
    "where the window stands adds nothing",
  );
  assert.deepEqual(thread.field.snapshot().rows, [], "so there is no scope row");
});

test("opening the row asks for the keyboard each time the magnifier is pressed", () => {
  const { thread } = make();
  thread.open(IN_THREAD);
  const first = thread.field.snapshot().focusRequests;
  thread.open(IN_THREAD);
  assert.equal(thread.field.snapshot().focusRequests, first + 1);
});

test("Return searches the thread and asks for the list in the panel", () => {
  const { thread, search, r, s } = make();
  thread.open(IN_THREAD);
  thread.field.setText("needle");
  assert.equal(thread.field.returnPressed(), true);
  assert.deepEqual(s().scope, IN_THREAD);
  assert.equal(s().query, "needle");
  assert.equal(search.snapshot().isOpen, true);
  assert.deepEqual([r().isListedInPanel, r().isListed, r().canReturn], [true, false, false]);
});

test("an opened result leaves the list; the field keeps its text and the row stays, with no `← Results`", () => {
  const { thread, results, r, s } = make();
  thread.open(IN_THREAD);
  thread.field.setText("needle");
  thread.field.returnPressed();
  results.open(result(5));
  assert.equal(r().isListedInPanel, false, "the thread's rows come back");
  assert.equal(r().canReturn, false, "`← Results` belongs to the centre column's list");
  assert.equal(thread.snapshot().isOpen, true);
  assert.equal(thread.field.snapshot().text, "needle");
  assert.equal(s().isOpen, true);
  assert.equal(thread.field.returnPressed(), true);
  assert.equal(r().isListedInPanel, true, "Return shows the list again, from its top");
});

test("a click on a result of the dropdown opens it through the results store", () => {
  const { thread, r } = make();
  thread.open(IN_THREAD);
  thread.field.setText("needle");
  thread.field.choose({ is: "result", result: result(5) });
  assert.equal(r().opening?.result.position, 5);
});

test("a click on a result of the top bar's dropdown opens it through the results store", () => {
  const { top, r } = make();
  top.setText("needle");
  top.choose({ is: "result", result: result(5) });
  assert.equal(r().opening?.result.position, 5);
});

test("the top bar's list is the centre column's and keeps its back button", () => {
  const { top, ask, r } = make();
  ask(top, "needle");
  assert.deepEqual([r().isListed, r().isListedInPanel], [true, false]);
});

test("the top bar's row `in this thread` shows its list in the panel (W3a ledger, row 17)", () => {
  const { top, thread, ask, r, s } = make();
  top.setPlace([IN_A, IN_THREAD]);
  top.setText("needle");
  top.choose({ is: "scope", scope: IN_THREAD });
  assert.deepEqual(s().scope, IN_THREAD);
  assert.deepEqual([r().isListed, r().isListedInPanel], [false, true]);
  assert.equal(thread.snapshot().isOpen, false, "the thread's own row stays closed");
  ask(top, "other");
  assert.deepEqual(
    [r().isListed, r().isListedInPanel],
    [true, false],
    "a Return on everywhere shows the centre's",
  );
});

test("the top bar's rows for a channel and everywhere show the centre column's list", () => {
  const { top, r } = make();
  top.setPlace([IN_A, IN_THREAD]);
  top.setText("needle");
  top.choose({ is: "scope", scope: IN_A });
  assert.deepEqual([r().isListed, r().isListedInPanel], [true, false]);
});

test("the panel's list of the top bar's run is no row's: an opening from it has no `← Results`", () => {
  const { top, results, r } = make();
  top.setPlace([IN_A, IN_THREAD]);
  top.setText("needle");
  top.choose({ is: "scope", scope: IN_THREAD });
  results.open(result(5));
  assert.equal(r().canReturn, false);
});

// Escape and the close button

test("Escape closes the dropdown, then the row, which closes the search and keeps the chip", async () => {
  const { thread, search, r, host } = make();
  host.list = { is: "candidates", list: [] };
  thread.open(IN_THREAD);
  thread.field.setText("needle");
  thread.field.returnPressed();
  await until("the run", () => search.snapshot().isOpen);
  thread.field.reopen();
  assert.equal(thread.field.snapshot().isDropdownOpen, true);
  assert.equal(thread.field.escape(), "closedDropdown");
  assert.equal(thread.snapshot().isOpen, true);
  assert.equal(thread.field.escape(), "cleared");
  assert.equal(thread.snapshot().isOpen, false, "the row is gone");
  assert.equal(thread.field.snapshot().text, "");
  assert.equal(search.snapshot().isOpen, false, "the search is closed");
  assert.deepEqual(
    thread.field.snapshot().chip,
    IN_THREAD,
    "the chip is the field's scope, which Escape does not take",
  );
  assert.equal(r().isListedInPanel, false);
});

test("Escape with nothing typed closes the row at once", () => {
  const { thread } = make();
  thread.open(IN_THREAD);
  assert.equal(thread.field.escape(), "cleared");
  assert.equal(thread.snapshot().isOpen, false);
});

test("the close button closes the row and the search, and the thread's rows come back", () => {
  const { thread, search, r } = make();
  thread.open(IN_THREAD);
  thread.field.setText("needle");
  thread.field.returnPressed();
  thread.close();
  assert.equal(thread.snapshot().isOpen, false);
  assert.equal(search.snapshot().isOpen, false);
  assert.equal(thread.field.snapshot().text, "");
  assert.equal(r().isListedInPanel, false);
});

test("W4 fix 3: Escape in the thread's field takes a top bar run's list out of the panel, as the close button does", () => {
  const { top, thread, search, r } = make();
  top.setPlace([IN_A, IN_THREAD]);
  top.setText("needle");
  top.choose({ is: "scope", scope: IN_THREAD });
  assert.equal(r().isListedInPanel, true);
  thread.open(IN_THREAD);
  assert.equal(thread.field.escape(), "cleared");
  assert.equal(thread.snapshot().isOpen, false);
  assert.equal(r().isListedInPanel, false, "no list without its row");
  assert.equal(search.snapshot().isOpen, true, "the top bar's run is the top bar's to end");
});

test("W4 fix 3: the other field leaving the thread's row on a run of its own does not take that run's list away", () => {
  const { top, thread, results, r } = make();
  top.setPlace([IN_A, IN_THREAD]);
  top.setText("needle");
  top.choose({ is: "scope", scope: IN_THREAD });
  thread.open(IN_THREAD);
  results.pickFrom([ALICE]); // the top bar's field starts the run again with these filters
  assert.equal(
    thread.snapshot().isOpen,
    false,
    "the row gives way to the run that is the top bar's",
  );
  assert.equal(r().isListedInPanel, true, "its list stays");
});

test("closing a row that holds no run changes nothing of the top bar's search", () => {
  const { top, thread, ask, search } = make();
  ask(top, "needle");
  thread.close();
  assert.equal(search.snapshot().isOpen, true, "the top bar's search is not the thread's to close");
  assert.equal(top.snapshot().text, "needle");
});

test("the thread's search ending ends the top bar's run of that thread, list, text and all", () => {
  const { top, thread, search, r } = make();
  top.setPlace([IN_A, IN_THREAD]);
  top.setText("needle");
  top.choose({ is: "scope", scope: IN_THREAD });
  thread.close();
  assert.equal(r().isListedInPanel, false, "the panel shows the thread's rows again");
  assert.equal(
    search.snapshot().isOpen,
    false,
    "a run of a thread that is gone has no search left",
  );
  assert.equal(top.snapshot().text, "", "the top bar shows nothing that nothing searches");
  assert.equal(top.snapshot().isDropdownOpen, false);
});

test("W4 fix 1: after the thread goes, Return in the top bar draws no list in another thread's panel", () => {
  const { top, thread, search, r } = make();
  top.setPlace([IN_A, IN_THREAD]);
  top.setText("needle");
  top.choose({ is: "scope", scope: IN_THREAD });
  // The shell's effects: the other thread opens, the thread's search ends, the place follows.
  thread.close();
  top.setPlace([IN_A, IN_OTHER_THREAD]);
  top.reopen();
  top.returnPressed();
  assert.deepEqual(
    [r().isListed, r().isListedInPanel],
    [false, false],
    "thread 1's run is drawn nowhere",
  );
  assert.equal(search.snapshot().isOpen, false);
});

test("W4 fix 1: under Files or GitHub (no thread in the place), Return in the top bar draws no list in the hidden panel", () => {
  const { top, thread, r } = make();
  top.setPlace([IN_A, IN_THREAD]);
  top.setText("needle");
  top.choose({ is: "scope", scope: IN_THREAD });
  thread.close();
  top.setPlace([IN_A]);
  top.returnPressed();
  assert.equal(r().isListedInPanel, false, "no panel to draw it in");
});

test("W4 fix 1: the thread's search ending leaves the top bar's run of a channel alone, with its centre list", () => {
  const { top, thread, search, r } = make();
  top.setPlace([IN_A, IN_THREAD]);
  top.setText("needle");
  top.choose({ is: "scope", scope: IN_A });
  thread.close();
  assert.equal(search.snapshot().isOpen, true);
  assert.deepEqual(search.snapshot().scope, IN_A);
  assert.equal(top.snapshot().text, "needle");
  assert.equal(r().isListed, true);
});

test("W4 fix 1: the thread's own run ends with the thread, as before", () => {
  const { thread, search } = make();
  thread.open(IN_THREAD);
  thread.field.setText("needle");
  thread.field.returnPressed();
  thread.close();
  assert.equal(search.snapshot().isOpen, false);
});

// one model, two fields

test("the thread's run takes the top bar's over and empties its field", () => {
  const { top, thread, ask, r, s } = make();
  ask(top, "alpha");
  assert.deepEqual(s().scope, EVERYWHERE);
  thread.open(IN_THREAD);
  ask(thread.field, "beta");
  assert.equal(s().query, "beta");
  assert.deepEqual(s().scope, IN_THREAD);
  assert.equal(top.snapshot().text, "", "the top bar no longer shows text nothing searches");
  assert.equal(top.snapshot().isDropdownOpen, false);
  assert.deepEqual([r().isListed, r().isListedInPanel], [false, true]);
});

test("the top bar's run closes the thread's row", () => {
  const { top, thread, ask, r, s } = make();
  thread.open(IN_THREAD);
  ask(thread.field, "alpha");
  assert.equal(thread.snapshot().isOpen, true);
  ask(top, "beta");
  assert.equal(s().query, "beta");
  assert.deepEqual(s().scope, EVERYWHERE);
  assert.equal(thread.snapshot().isOpen, false, "the panel shows its rows again");
  assert.equal(thread.field.snapshot().text, "");
  assert.deepEqual([r().isListed, r().isListedInPanel], [true, false], "the list is the top bar's");
});

test("the top bar's run closes an open row that holds no run: two fields are never both in use", () => {
  const { top, thread, ask, search } = make();
  thread.open(IN_THREAD);
  assert.equal(search.snapshot().isOpen, false);
  ask(top, "beta");
  assert.equal(thread.snapshot().isOpen, false);
});

test("the top bar's row for the thread starts its own search, whatever the thread's field holds", () => {
  const { top, thread, search, r } = make();
  top.setPlace([IN_A, IN_THREAD]);
  thread.open(IN_THREAD);
  thread.field.setText("alpha");
  thread.field.returnPressed();
  const before = search.snapshot().sessions;
  top.setText("alpha");
  top.choose({ is: "scope", scope: IN_THREAD });
  assert.equal(thread.snapshot().isOpen, false, "the thread's row closed");
  assert.ok(search.snapshot().sessions > before, "a new search, not the thread's run adopted");
  assert.equal(r().isListedInPanel, true);
});

test("a thread's row opened while the top bar's list is shown starts nothing, and its first run takes the list's place", () => {
  const { top, thread, ask, r, s } = make();
  ask(top, "alpha");
  thread.open(IN_THREAD);
  assert.deepEqual([r().isListed, s().query], [true, "alpha"], "an empty row is no run");
  ask(thread.field, "beta");
  assert.deepEqual([r().isListed, r().isListedInPanel], [false, true]);
});

test("the list's filters go through the top bar's field: a row the thread's field holds open and empty closes", () => {
  const { top, thread, ask, results, thread: t } = make();
  ask(top, "alpha");
  thread.open(IN_THREAD);
  results.pickFrom([ALICE]);
  assert.equal(t.snapshot().isOpen, false);
});

// a second thread

test("a second thread's field after the first ended starts clean, with its own scope", () => {
  const { thread, search, s, r } = make();
  thread.open(IN_THREAD);
  thread.field.setText("alpha");
  thread.field.returnPressed();
  thread.close();
  assert.equal(search.snapshot().isOpen, false);
  thread.open(IN_OTHER_THREAD);
  assert.deepEqual(thread.field.snapshot().chip, IN_OTHER_THREAD);
  assert.equal(thread.field.snapshot().text, "", "nothing of the first thread's words");
  assert.equal(r().isListedInPanel, false, "and nothing of its list");
  thread.field.setText("beta");
  thread.field.returnPressed();
  assert.deepEqual(s().scope, IN_OTHER_THREAD);
  assert.equal(s().query, "beta");
});

test("ending a thread's search that is not open changes nothing, and a second end changes nothing more", () => {
  const { thread, search } = make();
  let told = 0;
  thread.subscribe(() => told++);
  thread.close();
  assert.equal(thread.snapshot().isOpen, false);
  assert.equal(search.snapshot().isOpen, false);
  thread.open(IN_THREAD);
  thread.close();
  const after = told;
  thread.close();
  assert.equal(thread.snapshot().isOpen, false);
  assert.equal(told, after, "no change is told for a thread's search already ended");
});

test("W4 fix 2: the row keeps the scope it was opened for, so that another thread's panel does not draw it", () => {
  const { thread } = make();
  assert.equal(thread.snapshot().scope, undefined);
  thread.open(IN_THREAD);
  assert.deepEqual(thread.snapshot().scope, IN_THREAD);
  const open = thread.snapshot();
  thread.open({ ...IN_THREAD });
  assert.equal(thread.snapshot(), open, "the same thread again is no change");
  thread.open(IN_OTHER_THREAD);
  assert.deepEqual(thread.snapshot().scope, IN_OTHER_THREAD);
  assert.notEqual(thread.snapshot(), open);
  thread.close();
  assert.equal(thread.snapshot().scope, undefined);
});

test("the thread's snapshot is the same object until the row opens or closes", () => {
  const { thread } = make();
  const first = thread.snapshot();
  assert.equal(thread.snapshot(), first);
  thread.open(IN_THREAD);
  assert.notEqual(thread.snapshot(), first);
  const open = thread.snapshot();
  thread.open(IN_THREAD);
  assert.equal(
    thread.snapshot(),
    open,
    "the magnifier pressed on an open row changes nothing of the row",
  );
});

test("the page going ends both fields' waits and closes the search", () => {
  const { main, search, waits } = make();
  main.field.setText("alpha");
  main.thread.open(IN_THREAD);
  main.thread.field.setText("beta");
  assert.equal(waits.sleeping, 2, "each field waits for its own text");
  main.dispose();
  assert.equal(waits.sleeping, 0, "neither wait is left to start a run");
  assert.equal(search.snapshot().isOpen, false);
});

test("the page going closes the search a field started", () => {
  const { main, search, ask } = make();
  ask(main.field, "needle");
  assert.equal(search.snapshot().isOpen, true);
  main.dispose();
  assert.equal(search.snapshot().isOpen, false);
});
