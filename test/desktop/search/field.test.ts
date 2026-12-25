/**
 * The search field's state machine (design 2.2, 3, 8; U3's rules): the 250 ms wait and the least length, the scope rows and their order, the selection, what Return and
 * a click hand out, the steps of Escape, the dropdown the owner closed, and the input method's guard. The run is the real store over a stand-in link; the wait is a
 * clock the test fires. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createField, type FieldModel } from "../../../app/pages/shell/search/field.ts";
import type { Scope, SearchResult } from "../../../app/pages/shell/search/model.ts";
import { createSearch } from "../../../app/pages/shell/search/model.ts";
import {
  A,
  ALICE,
  cand,
  deletion,
  done,
  FakeHost,
  fakeReading,
  found,
  ManualClock,
  nameOf,
  say,
  settle,
  stopped,
  until,
} from "./rig.ts";

const EVERYWHERE: Scope = { is: "everywhere" };
const IN_A: Scope = { is: "channel", channel: A };
const ROOT = { device: "03".repeat(32), name: nameOf(4) };
const IN_THREAD: Scope = { is: "thread", channel: A, root: ROOT };

function make(options: { scoped?: boolean } = {}) {
  const host = new FakeHost();
  const reading = fakeReading();
  const waits = new ManualClock();
  const search = createSearch({ host, reading, clock: new ManualClock(), now: () => 1000 });
  const shown: Scope[] = [];
  const opened: SearchResult[] = [];
  const field = createField(search, { clock: waits, ...options });
  field.showFullList = (scope) => shown.push(scope);
  field.openResult = (result) => opened.push(result);
  const f = () => field.snapshot();
  const s = () => search.snapshot();
  const kinds = () => f().rows.map((row) => row.is);
  /** The highlighted row, none with no highlight. */
  const picked = () => f().rows[f().selectedIndex ?? -1];
  /** The scopes the scope rows offer; a field with one scope has no scope row. */
  const offered = () => f().rows.flatMap((row) => (row.is === "scope" ? [row.scope] : []));

  /** Types `text` and lets the wait end, with the link listing `positions`; returns once the run asked for its batch. */
  async function typeAndSearch(text: string, positions: number[] = []) {
    host.list = {
      is: "candidates",
      list: positions.toSorted((a, b) => b - a).map((p) => cand(p)),
    };
    const before = host.opens.length;
    field.setText(text);
    await until("the wait started", () => waits.sleeping === 1);
    waits.fire();
    if (positions.length > 0) await until("the batch is asked", () => host.opens.length > before);
    else await until("the run started", () => s().isOpen);
  }
  /** The link tells every position of the asked batch, then the batch's end. */
  function tell(positions: number[], words = "a needle here") {
    const run = host.opens.at(-1)?.run ?? 0;
    for (const p of positions.toSorted((a, b) => a - b)) reading.found(found(run, p, say(words)));
    reading.found(done(run));
  }
  return {
    host,
    reading,
    waits,
    search,
    field,
    shown,
    opened,
    f,
    s,
    kinds,
    picked,
    offered,
    typeAndSearch,
    tell,
  };
}

const resultRow = (f: FieldModel, index: number) => f.snapshot().rows[index];

// the wait and the least length

test("a run starts only after 250 milliseconds without typing", async () => {
  const { waits, field, f, s } = make();
  field.setText("ne");
  await until("the wait started", () => waits.sleeping === 1);
  assert.deepEqual(waits.durations, [250]);
  assert.equal(s().isOpen, false, "nothing runs while the owner types");
  assert.equal(f().isDropdownOpen, false);
  waits.fire();
  await until("the run started", () => s().isOpen);
  assert.equal(s().query, "ne");
  assert.deepEqual(s().scope, EVERYWHERE);
  assert.equal(f().isDropdownOpen, true);
});

test("each key starts the wait again and only the last text runs", async () => {
  const { host, waits, field, s } = make();
  field.setText("ne");
  await until("the first wait", () => waits.sleeping === 1);
  field.setText("nee");
  field.setText("need");
  assert.equal(waits.sleeping, 1, "only the last wait is left");
  waits.fire();
  await until("the run started", () => s().isOpen);
  assert.equal(s().query, "need");
  assert.equal(host.lists.length, 1, "one run for three keys");
});

test("one character or only spaces start nothing and stop what ran", async () => {
  const { waits, field, f, s, typeAndSearch } = make();
  await typeAndSearch("ne");
  assert.equal(s().isOpen, true);
  field.setText("n");
  assert.equal(s().isOpen, false, "under the least length the run stops");
  assert.equal(f().isDropdownOpen, false);
  assert.equal(waits.sleeping, 0, "and no wait is left to start another");
  field.setText("  a  ");
  assert.equal(waits.sleeping, 0, "the spaces at the ends do not count");
  field.setText(" ab ");
  await until("the wait started", () => waits.sleeping === 1);
  waits.fire();
  await until("the run started", () => s().isOpen);
  assert.equal(s().query, "ab", "the query is the trimmed text");
});

test("the least length counts characters as the owner sees them: one emoji or one accented letter is one", () => {
  const { waits, field } = make();
  field.setText("👍");
  assert.equal(waits.sleeping, 0, "an emoji of two units is one character");
  field.setText("é");
  assert.equal(waits.sleeping, 0, "a letter and its mark are one character");
  field.setText("👍👍");
  assert.equal(waits.sleeping, 1);
});

test("emptying the field closes the search", async () => {
  const { field, f, s, typeAndSearch } = make();
  await typeAndSearch("needle");
  field.setText("");
  assert.equal(s().isOpen, false);
  assert.equal(f().isDropdownOpen, false);
});

test("the same query and scope does not start the run again", async () => {
  const { host, waits, field, typeAndSearch } = make();
  await typeAndSearch("needle");
  field.setText("needle ");
  await until("the wait started", () => waits.sleeping === 1);
  waits.fire();
  await settle();
  assert.equal(host.lists.length, 1, "a trailing space is the same query");
});

// the input method

test("the keys of an input method are not the field's: the whole guard of the composer", () => {
  const { field } = make();
  assert.equal(field.isImeKey({ isComposing: false, keyCode: 13 }), false);
  assert.equal(
    field.isImeKey({ isComposing: true, keyCode: 13 }),
    true,
    "the event says it composes",
  );
  assert.equal(
    field.isImeKey({ isComposing: false, keyCode: 229 }),
    true,
    "keyCode 229 is the input method's",
  );
  field.compositionStart();
  assert.equal(
    field.isImeKey({ isComposing: false, keyCode: 13 }),
    true,
    "the flag set between the two events",
  );
  field.compositionEnd();
  assert.equal(field.isImeKey({ isComposing: false, keyCode: 13 }), false);
});

test("a composition does not start a run: its text is searched when it ends (C20)", async () => {
  const { host, waits, field, f, s } = make();
  field.compositionStart();
  field.setText("に");
  field.setText("にほ");
  assert.equal(waits.sleeping, 0, "no wait runs for text the input method has not committed");
  assert.equal(f().text, "にほ", "the field still shows it");
  assert.equal(host.lists.length, 0);
  field.compositionEnd();
  await until("the wait started", () => waits.sleeping === 1);
  waits.fire();
  await until("the run started", () => s().isOpen);
  assert.equal(s().query, "にほ");
});

test("a composition that starts over a pending wait cancels it", async () => {
  const { waits, field, s } = make();
  field.setText("ne");
  await until("the wait started", () => waits.sleeping === 1);
  field.compositionStart();
  assert.equal(waits.sleeping, 0);
  assert.equal(s().isOpen, false);
});

test("a chip set during a composition starts no run of the uncommitted text (C20)", async () => {
  const { waits, field, s } = make({ scoped: true });
  field.compositionStart();
  field.setText("にほ");
  field.setChip(IN_THREAD);
  assert.equal(s().isOpen, false, "the uncommitted text was searched");
  assert.equal(waits.sleeping, 0);
  field.compositionEnd();
  await until("the wait started", () => waits.sleeping === 1);
  waits.fire();
  await until("the run started", () => s().isOpen);
  assert.equal(s().query, "にほ");
  assert.deepEqual(s().scope, IN_THREAD, "the committed text is searched in the chip's scope");
});

test("a composition that commits nothing does not reopen a dropdown Escape closed", async () => {
  const { waits, field, f, typeAndSearch } = make();
  await typeAndSearch("needle");
  assert.equal(field.escape(), "closedDropdown");
  field.compositionStart();
  field.compositionEnd(); // cancelled: the text did not change
  assert.equal(waits.sleeping, 0, "no wait: nothing changed");
  assert.equal(f().isDropdownOpen, false);
});

test("a composition that commits new text searches it and opens the dropdown", async () => {
  const { waits, field, f, s, typeAndSearch } = make();
  await typeAndSearch("needle");
  assert.equal(field.escape(), "closedDropdown");
  field.compositionStart();
  field.setText("needle に");
  field.compositionEnd();
  await until("the wait started", () => waits.sleeping === 1);
  waits.fire();
  await until("the run of the new text", () => s().query === "needle に");
  assert.equal(
    f().isDropdownOpen,
    true,
    "a key changed the text: the dropdown is the owner's to see",
  );
});

test("a composition that starts over a pending wait and commits nothing still searches the text", async () => {
  const { waits, field, s } = make();
  field.setText("ne");
  await until("the wait started", () => waits.sleeping === 1);
  field.compositionStart();
  field.compositionEnd();
  await until("the wait started again", () => waits.sleeping === 1);
  waits.fire();
  await until("the run started", () => s().isOpen);
  assert.equal(s().query, "ne");
});

test("a chip set during a composition that commits nothing still runs the chip's scope", async () => {
  const { waits, field, f, s, typeAndSearch } = make({ scoped: true });
  await typeAndSearch("needle");
  assert.deepEqual(s().scope, EVERYWHERE);
  field.compositionStart();
  field.setText("needle に");
  field.setChip(IN_THREAD); // the magnifier: begin() returns while composing
  field.setText("needle"); // the owner cancels the composition
  field.compositionEnd();
  await until("the run of the chip's scope", () => s().scope.is === "thread");
  assert.deepEqual(f().chip, IN_THREAD);
  assert.equal(s().query, "needle");
  assert.equal(waits.sleeping, 0, "the chip runs at once, as outside a composition");
  assert.equal(f().isDropdownOpen, true);
});

test("a composition that commits nothing, with no chip set during it, starts no run", async () => {
  const { host, field, typeAndSearch } = make();
  await typeAndSearch("needle");
  const opened = host.opens.length;
  field.compositionStart();
  field.compositionEnd();
  assert.equal(host.opens.length, opened, "the run on screen stays");
});

test("a composition that commits nothing, over a wait Escape cut short, does not reopen the dropdown", async () => {
  const { waits, field, f, s, typeAndSearch } = make();
  await typeAndSearch("ne");
  field.setText("nee");
  assert.equal(field.escape(), "closedDropdown"); // within the wait (U3 cr1)
  field.compositionStart();
  field.compositionEnd(); // the text did not change
  await until("the wait started again", () => waits.sleeping === 1);
  waits.fire();
  await until("the run of nee", () => s().query === "nee");
  assert.equal(f().isDropdownOpen, false, "no key came: the dropdown stays closed");
});

test("a composition that commits nothing, over a wait ⌘F cut short, does not reopen the dropdown", async () => {
  const { waits, field, f, s, typeAndSearch } = make();
  await typeAndSearch("ne");
  field.setText("nee");
  field.requestFocus(); // within the wait (U3 c5, c6)
  field.compositionStart();
  field.compositionEnd();
  await until("the wait started again", () => waits.sleeping === 1);
  waits.fire();
  await until("the run of nee", () => s().query === "nee");
  assert.equal(f().isDropdownOpen, false, "no key came: the dropdown stays closed");
});

test("a composition that commits nothing, over a wait, keeps the row the owner moved to", async () => {
  const { waits, field, typeAndSearch, picked } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("ne");
  field.setText("nee"); // a key: the wait is pending over the open dropdown
  assert.equal(field.move(1), true);
  const row = picked();
  assert.equal(row?.is, "scope");
  field.compositionStart();
  field.compositionEnd(); // the text did not change: no new key
  assert.equal(waits.sleeping, 1, "the wait is back");
  assert.deepEqual(picked(), row, "the owner's row stays");
});

// scopes

test("the scope rows are everywhere then where the window stands", () => {
  const { field, f, offered } = make();
  field.setPlace([IN_A, IN_THREAD]);
  assert.deepEqual(offered(), [EVERYWHERE, IN_A, IN_THREAD]);
  assert.deepEqual(f().shownScope, EVERYWHERE, "the run is everywhere's");
  field.setPlace([IN_A, EVERYWHERE, IN_A]);
  assert.deepEqual(offered(), [EVERYWHERE, IN_A], "each scope once");
});

test("a window with no channel offers everywhere alone and no scope rows", async () => {
  const { field, f, kinds, typeAndSearch, tell, offered } = make();
  field.setPlace([]);
  assert.deepEqual([offered(), f().shownScope], [[], EVERYWHERE]);
  await typeAndSearch("needle", [5]);
  tell([5]);
  assert.deepEqual(kinds(), ["result", "all"], "one scope is no choice: the last row says it");
});

test("the chip of a field of one scope runs its scope at once", async () => {
  const { waits, field, f, s, typeAndSearch } = make({ scoped: true });
  await typeAndSearch("needle");
  field.setChip(IN_THREAD);
  await until("the chip's run started", () => s().scope.is === "thread");
  assert.equal(waits.sleeping, 0, "a chip does not wait 250 ms");
  assert.deepEqual(s().scope, IN_THREAD);
  assert.equal(f().isDropdownOpen, true);
});

test("the chip asks for the keyboard", () => {
  const { field, f } = make({ scoped: true });
  const before = f().focusRequests;
  field.setChip(IN_THREAD);
  assert.equal(f().focusRequests, before + 1);
  field.requestFocus();
  assert.equal(f().focusRequests, before + 2);
});

test("a field of one scope offers its chip's and no other", () => {
  const { field, f, offered } = make({ scoped: true });
  field.setPlace([IN_A]);
  assert.deepEqual([offered(), f().shownScope], [[], EVERYWHERE], "not where the window stands");
  field.setChip(IN_THREAD);
  assert.deepEqual([offered(), f().shownScope], [[], IN_THREAD]);
});

// rows and selection

test("the rows are the scopes, the newest five and the last row", async () => {
  const { field, f, kinds, typeAndSearch, tell } = make();
  field.setPlace([IN_A]);
  const all = Array.from({ length: 8 }, (_, i) => i + 1);
  await typeAndSearch("needle", all);
  tell(all);
  assert.deepEqual(kinds(), ["scope", "scope", ...Array(5).fill("result"), "all"]);
  const last = f().rows.at(-1);
  assert.deepEqual(
    last,
    { is: "all", scope: EVERYWHERE, count: 8 },
    "the count is the matches, not the five shown",
  );
  const first = resultRow(field, 2);
  assert.equal(first?.is === "result" && first.result.position, 8, "newest first");
});

test("down and up move through the rows, from none and back to none", async () => {
  const { field, f, typeAndSearch, tell } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("needle", [1, 2]);
  tell([1, 2]); // 2 scopes + 2 results + the last row = 5 rows
  assert.equal(f().selectedIndex, undefined);
  assert.equal(field.move(-1), true);
  assert.equal(f().selectedIndex, undefined, "up from none stays none");
  for (const want of [0, 1, 2, 3, 4, 4]) {
    assert.equal(field.move(1), true);
    assert.equal(f().selectedIndex, want);
  }
  for (const want of [3, 2, 1, 0]) {
    assert.equal(field.move(-1), true);
    assert.equal(f().selectedIndex, want);
  }
  assert.equal(field.move(-1), true);
  assert.equal(f().selectedIndex, undefined, "up from the first row gives none back");
});

test("the arrows are not taken while the dropdown is closed", () => {
  const { field } = make();
  assert.equal(field.move(1), false);
  assert.equal(field.move(-1), false);
});

test("the selection stays on its result when the list moves under it", async () => {
  const { reading, field, f, typeAndSearch, tell, picked } = make();
  await typeAndSearch("needle", [3, 2, 1]);
  tell([1, 2, 3]);
  for (let i = 0; i < 3; i++) assert.equal(field.move(1), true);
  const selected = picked();
  assert.equal(selected?.is === "result" && selected.result.position, 1);
  assert.equal(f().selectedIndex, 2, "the oldest of three results is the third row");
  // A deletion above it moves the list: a batch tells the readers at its end, so a new match cannot arrive mid-batch, but a deletion can.
  reading.delivered(deletion(A, [[ALICE, nameOf(3)]]));
  const after = picked();
  assert.equal(after?.is === "result" && after.result.position, 1);
  assert.equal(f().selectedIndex, 1, "a row above it went; the selection followed its result");
});

test("typing clears the selection", async () => {
  const { field, f, typeAndSearch, tell } = make();
  await typeAndSearch("needle", [1]);
  tell([1]);
  field.move(1);
  assert.notEqual(f().selectedIndex, undefined);
  field.setText("needles");
  assert.equal(f().selectedIndex, undefined);
});

// Return and clicks

test("Return with no selection shows the full list of the first scope", async () => {
  const { field, f, shown, opened, typeAndSearch, tell } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("needle", [1]);
  tell([1]);
  assert.equal(field.returnPressed(), true);
  assert.deepEqual(shown, [EVERYWHERE]);
  assert.deepEqual(opened, []);
  assert.equal(f().isDropdownOpen, false, "the dropdown closes on an intent");
});

test("Return on a scope row runs that scope and shows its list", async () => {
  const { host, field, shown, s, typeAndSearch, tell, picked } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("needle", [1]);
  tell([1]);
  field.move(1);
  field.move(1); // the second scope row: in the channel
  assert.deepEqual(picked(), { is: "scope", scope: IN_A });
  assert.equal(field.returnPressed(), true);
  assert.deepEqual(shown, [IN_A]);
  await until("the run is the channel's", () => s().scope.is === "channel");
  assert.equal(host.lists.at(-1)?.scope.is, "channel");
});

test("Return on a result opens it and on the last row shows all", async () => {
  const { field, f, shown, opened, typeAndSearch, tell, picked } = make();
  await typeAndSearch("needle", [1, 2]);
  tell([1, 2]);
  field.move(1);
  assert.equal(field.returnPressed(), true);
  assert.deepEqual(
    opened.map((r) => r.position),
    [2],
    "the newest result is the first row",
  );
  assert.deepEqual(shown, []);
  field.focused(); // the dropdown comes back over the run that goes on, with nothing selected
  assert.equal(f().isDropdownOpen, true);
  assert.equal(f().selectedIndex, undefined);
  field.move(1);
  field.move(1);
  field.move(1);
  assert.equal(picked()?.is, "all");
  assert.equal(field.returnPressed(), true);
  assert.deepEqual(shown, [EVERYWHERE]);
});

test("a click on a row does what Return does", async () => {
  const { field, f, shown, opened, typeAndSearch, tell } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("needle", [1]);
  tell([1]);
  const rows = f().rows;
  field.choose(rows[1] as never); // in the channel
  assert.deepEqual(shown, [IN_A]);
  field.choose(rows[2] as never);
  assert.deepEqual(
    opened.map((r) => r.position),
    [1],
  );
  field.choose(rows[3] as never);
  assert.deepEqual(shown, [IN_A, EVERYWHERE]);
});

test("Return before the wait ended searches the text on screen now", async () => {
  const { waits, field, shown, s } = make();
  field.setText("needle");
  await until("the wait started", () => waits.sleeping === 1);
  assert.equal(field.returnPressed(), true);
  assert.equal(s().query, "needle", "the run did not wait for the 250 ms");
  assert.deepEqual(shown, [EVERYWHERE]);
  assert.equal(waits.sleeping, 0, "the wait is over");
});

test("Return under the least length is not taken", () => {
  const { field, shown } = make();
  field.setText("n");
  assert.equal(field.returnPressed(), false);
  assert.deepEqual(shown, []);
});

test("with no handler an intent is held and the dropdown closes", async () => {
  const { field, f, typeAndSearch, tell } = make();
  field.showFullList = undefined;
  field.openResult = undefined;
  await typeAndSearch("needle", [1]);
  tell([1]);
  assert.equal(field.returnPressed(), true);
  assert.equal(f().isDropdownOpen, false);
});

// Escape

test("Escape closes the dropdown, then clears the field, then gives the keyboard back", async () => {
  const { field, f, s, typeAndSearch, tell } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("needle", [1]);
  tell([1]);
  assert.equal(field.escape(), "closedDropdown");
  assert.equal(f().isDropdownOpen, false);
  assert.equal(f().text, "needle", "the first Escape keeps the text");
  assert.equal(s().isOpen, true, "and the search");
  assert.equal(field.escape(), "cleared");
  assert.equal(f().text, "");
  assert.equal(s().isOpen, false, "the second Escape closes the search");
  assert.equal(field.escape(), "leaves", "nothing left to clear");
});

test("dismiss closes the dropdown and keeps the search, and the field's focus opens it again", async () => {
  const { field, f, s, typeAndSearch } = make();
  await typeAndSearch("needle");
  field.dismiss();
  assert.equal(f().isDropdownOpen, false);
  assert.equal(s().isOpen, true);
  field.focused();
  assert.equal(f().isDropdownOpen, true, "the field's focus opens it again over the same search");
});

test("focus does not open the dropdown over a text nothing ran for", () => {
  const { field, f } = make();
  field.setText("needle");
  field.focused();
  assert.equal(f().isDropdownOpen, false, "nothing ran yet");
});

// the dropdown the owner closed

/** Opens the dropdown over a run of "ne" with one more key typed: the wait of the new text is pending, and the dropdown is still up. */
async function oneMoreKeyOverAnOpenDropdown(m: ReturnType<typeof make>) {
  await m.typeAndSearch("ne");
  assert.equal(m.f().isDropdownOpen, true);
  m.field.setText("nee");
  await until("the new wait", () => m.waits.sleeping === 1);
}

/** The pending wait ends: its run starts, and the test resumes once it has. */
async function endTheWait(m: ReturnType<typeof make>) {
  const lists = m.host.lists.length;
  m.waits.fire();
  await until(
    "the wait ended and the run started",
    () => m.waits.sleeping === 0 && m.host.lists.length > lists,
  );
}

test("Escape during a pending wait keeps the dropdown closed and the run starts", async () => {
  const m = make();
  await oneMoreKeyOverAnOpenDropdown(m);
  assert.equal(m.field.escape(), "closedDropdown");
  await endTheWait(m);
  assert.equal(m.s().query, "nee", "the search goes on with the new text");
  assert.equal(
    m.f().isDropdownOpen,
    false,
    "the dropdown the owner closed with Escape does not open again by itself",
  );
  assert.equal(m.field.escape(), "cleared", "so the next Escape clears");
});

test("a click outside during a pending wait keeps the dropdown closed", async () => {
  const m = make();
  await oneMoreKeyOverAnOpenDropdown(m);
  m.field.dismiss();
  await endTheWait(m);
  assert.equal(m.s().query, "nee");
  assert.equal(m.f().isDropdownOpen, false);
});

test("the keyboard gone during a pending wait keeps the dropdown closed", async () => {
  const m = make();
  await oneMoreKeyOverAnOpenDropdown(m);
  m.field.focusLost();
  await endTheWait(m);
  assert.equal(m.s().query, "nee");
  assert.equal(m.f().isDropdownOpen, false);
});

test("a key after Escape opens the dropdown at the end of its wait", async () => {
  const m = make();
  await m.typeAndSearch("ne");
  assert.equal(m.field.escape(), "closedDropdown");
  m.field.setText("nee");
  await until("the new wait", () => m.waits.sleeping === 1);
  await endTheWait(m);
  assert.equal(
    m.f().isDropdownOpen,
    true,
    "typing opens it again, as the owner closed it before this key",
  );
});

test("the chip opens the dropdown after Escape closed it", async () => {
  const m = make({ scoped: true });
  await m.typeAndSearch("ne");
  assert.equal(m.field.escape(), "closedDropdown");
  m.field.setChip(IN_THREAD);
  assert.equal(m.f().isDropdownOpen, true, "the chip is a new search the owner asked for");
});

test("the magnifier within 250 ms of a key leaves the dropdown closed until the next key (U3 c5, c6)", async () => {
  const m = make({ scoped: true });
  await m.typeAndSearch("ne");
  m.field.dismiss();
  m.field.setText("nee");
  await until("the new wait", () => m.waits.sleeping === 1);
  m.field.setChip(IN_THREAD);
  assert.equal(m.f().isDropdownOpen, false, "the magnifier did not open it");
  assert.equal(m.waits.sleeping, 1, "the wait goes on");
  await endTheWait(m);
  assert.deepEqual(m.s().scope, IN_THREAD, "and its run takes the chip's scope");
  assert.equal(m.s().query, "nee");
  assert.equal(m.f().isDropdownOpen, false, "the wait did not open it");
  m.field.setText("need");
  await until("the new wait", () => m.waits.sleeping === 1);
  await endTheWait(m);
  assert.equal(m.f().isDropdownOpen, true, "the next key does");
});

test("the magnifier within 250 ms of a key closes a dropdown that was open", async () => {
  const m = make({ scoped: true });
  await oneMoreKeyOverAnOpenDropdown(m);
  m.field.setChip(IN_THREAD);
  assert.equal(m.f().isDropdownOpen, false);
  await endTheWait(m);
  assert.equal(m.f().isDropdownOpen, false);
});

test("⌘F within 250 ms of a key leaves the dropdown closed until the next key (U3 c5, c6)", async () => {
  const m = make();
  await oneMoreKeyOverAnOpenDropdown(m);
  m.field.requestFocus(); // the field holds the keyboard already: no focus event reaches focused()
  assert.equal(m.f().isDropdownOpen, false);
  assert.equal(m.f().focusRequests, 1, "the view still takes the keyboard");
  await endTheWait(m);
  assert.equal(m.s().query, "nee", "the run starts");
  assert.equal(m.f().isDropdownOpen, false, "the wait did not open it");
  m.field.setText("need");
  await until("the new wait", () => m.waits.sleeping === 1);
  await endTheWait(m);
  assert.equal(m.f().isDropdownOpen, true, "the next key does");
});

test("⌘F outside a wait leaves an open dropdown open", async () => {
  const m = make();
  await m.typeAndSearch("ne");
  m.field.requestFocus();
  assert.equal(m.f().isDropdownOpen, true);
});

test("a click or down opens the dropdown again over a run that goes", async () => {
  const { field, f, s, typeAndSearch, tell } = make();
  await typeAndSearch("ne", [5]);
  tell([5]);
  assert.equal(field.escape(), "closedDropdown");
  assert.equal(s().isOpen, true);
  assert.equal(field.reopen(), true, "a click on the field");
  assert.equal(f().isDropdownOpen, true);
  field.dismiss();
  assert.equal(field.move(1), true, "the down arrow is taken to open it");
  assert.equal(f().isDropdownOpen, true);
  assert.equal(f().selectedIndex, undefined, "and selects nothing");
  assert.equal(field.move(1), true, "the next one selects");
  assert.equal(f().selectedIndex, 0);
});

test("up, and anything over no run, leave the dropdown closed", async () => {
  const { field, f, typeAndSearch } = make();
  await typeAndSearch("ne");
  assert.equal(field.escape(), "closedDropdown");
  assert.equal(field.move(-1), false, "up does not open it");
  assert.equal(f().isDropdownOpen, false);
  assert.equal(field.escape(), "cleared");
  field.setText("needle");
  assert.equal(field.reopen(), false, "no run of this text: nothing to show");
  assert.equal(field.move(1), false);
  assert.equal(f().isDropdownOpen, false);
});

test("the keyboard gone closes the dropdown and keeps the search, and its return opens it", async () => {
  const { field, f, s, typeAndSearch } = make();
  await typeAndSearch("ne");
  assert.equal(f().isDropdownOpen, true);
  field.focusLost();
  assert.equal(f().isDropdownOpen, false, "as a click outside does");
  assert.equal(s().isOpen, true);
  field.focused();
  assert.equal(f().isDropdownOpen, true, "and the keyboard coming back opens it");
});

// the scope that runs

test("the dropdown reopened on focus is of the scope that runs", async () => {
  const { field, f, s, typeAndSearch, tell, picked } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("ne", [5]);
  tell([5]);
  field.move(1);
  field.move(1);
  assert.deepEqual(picked(), { is: "scope", scope: IN_A });
  assert.equal(field.returnPressed(), true);
  // The message is in the cache: the channel's run matches it at once and asks the link for nothing.
  await until(
    "the channel's run is done",
    () => s().scope.is === "channel" && s().state === "done",
  );
  assert.equal(f().isDropdownOpen, false);
  field.focused(); // the owner clicks elsewhere and back into the field
  assert.equal(f().isDropdownOpen, true);
  assert.deepEqual(s().scope, IN_A, "the run did not change");
  assert.deepEqual(f().shownScope, s().scope, "the labels name the scope the run is of");
  assert.deepEqual(
    f().rows.at(-1),
    { is: "all", scope: IN_A, count: 1 },
    "`Show all` is of the channel's run",
  );
});

test("Return with no selection on the reopened dropdown keeps the run that goes", async () => {
  const { host, field, shown, s, typeAndSearch, tell } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("ne", [5]);
  tell([5]);
  field.move(1);
  field.move(1);
  assert.equal(field.returnPressed(), true);
  await until("the channel's run started", () => host.lists.at(-1)?.scope.is === "channel");
  field.focused();
  shown.length = 0;
  assert.equal(field.returnPressed(), true);
  assert.deepEqual(
    shown,
    [IN_A],
    "the row's `Show all` is the channel's, and so is the Return that picks it",
  );
  assert.deepEqual(s().scope, IN_A);
});

test("a new key waits with the labels of the run on screen", async () => {
  const { host, field, f, typeAndSearch, tell } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("ne", [5]);
  tell([5]);
  field.move(1);
  field.move(1);
  field.returnPressed();
  await until("the channel's run started", () => host.lists.at(-1)?.scope.is === "channel");
  field.focused();
  field.setText("nee");
  assert.deepEqual(
    f().shownScope,
    IN_A,
    "during the wait the rows are still the channel run's: so are their labels",
  );
});

test("the labels are the first scope's while nothing runs", () => {
  const { field, f } = make({ scoped: true });
  assert.deepEqual(f().shownScope, EVERYWHERE);
  field.setChip(IN_THREAD);
  assert.deepEqual(f().shownScope, IN_THREAD);
});

// a stopped run

test("Return searches again after the run stopped, with the same text", async () => {
  const { host, reading, field, s, typeAndSearch } = make();
  await typeAndSearch("needle", [5]);
  reading.found(stopped(host.opens.at(-1)?.run ?? 0));
  assert.equal(s().state, "stopped");
  const lists = host.lists.length;
  assert.equal(field.returnPressed(), true);
  await until("a run started again", () => host.lists.length > lists);
  assert.notEqual(s().state, "stopped", "`Search again.` is obeyed with the same text");
});

test("the same text typed again searches again after the run stopped", async () => {
  const { host, reading, waits, field, s, typeAndSearch } = make();
  await typeAndSearch("needle", [3]);
  reading.found(stopped(host.opens.at(-1)?.run ?? 0));
  const lists = host.lists.length;
  field.setText("needle ");
  await until("the wait", () => waits.sleeping === 1);
  waits.fire();
  await until("a run started again", () => host.lists.length > lists);
  assert.notEqual(s().state, "stopped");
});

// a row taken while the wait is pending

test("a scope row taken during a pending wait keeps its run and the dropdown closed", async () => {
  const { host, waits, field, f, s, typeAndSearch } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("ne");
  assert.equal(f().isDropdownOpen, true);
  field.setText("nee");
  await until("the new wait", () => waits.sleeping === 1);
  field.choose({ is: "scope", scope: IN_A });
  await until("the channel's run started", () => host.lists.at(-1)?.scope.is === "channel");
  assert.equal(f().isDropdownOpen, false, "the row closed the dropdown");
  assert.equal(waits.sleeping, 0, "and the wait that was pending is cancelled");
  waits.fire();
  await settle();
  assert.deepEqual(s().scope, IN_A, "the wait's run did not replace the scope the owner picked");
  assert.equal(f().isDropdownOpen, false, "the wait did not open the dropdown the row closed");
});

test("a result taken during a pending wait is not undone by the wait", async () => {
  const { waits, field, f, opened, typeAndSearch, tell } = make();
  await typeAndSearch("ne", [5]);
  tell([5]);
  assert.equal(f().isDropdownOpen, true);
  field.setText("nee");
  await until("the new wait", () => waits.sleeping === 1);
  field.choose(f().rows[0] as never); // the result (everywhere is the only scope: no scope rows)
  assert.deepEqual(
    opened.map((r) => r.position),
    [5],
  );
  assert.equal(waits.sleeping, 0, "the wait is cancelled");
  assert.equal(f().isDropdownOpen, false);
  assert.equal(field.reopen(), false, "a click on the field does not bring it back");
  field.focused();
  assert.equal(f().isDropdownOpen, false, "nor does the keyboard");
  assert.equal(field.move(1), false, "nor down");
  assert.equal(f().isDropdownOpen, false);
});

test("the selection is cleared where a row closes the dropdown, and a chosen row is not selected on reopening", async () => {
  const { field, f, s, shown, opened, typeAndSearch, tell } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("ne", [5]);
  tell([5]);
  field.move(1);
  field.move(1);
  assert.notEqual(f().selectedIndex, undefined);
  assert.equal(field.returnPressed(), true);
  assert.equal(f().selectedIndex, undefined, "a scope row");
  await until(
    "the channel's run is done",
    () => s().scope.is === "channel" && s().state === "done",
  );
  field.focused();
  assert.equal(f().isDropdownOpen, true);
  assert.equal(f().selectedIndex, undefined, "a reopened dropdown selects nothing");
  field.dismiss();
  field.focused();
  field.move(1);
  field.move(1);
  field.move(1);
  assert.notEqual(f().selectedIndex, undefined);
  field.choose(f().rows[2] as never); // the result
  assert.equal(f().selectedIndex, undefined, "a result");
  assert.deepEqual(
    opened.map((r) => r.position),
    [5],
  );
  field.focused();
  shown.length = 0;
  assert.equal(field.returnPressed(), true);
  assert.equal(
    opened.length === 1 && shown.length === 1,
    true,
    "Return with nothing selected does not open the result again",
  );
});

// Escape during the wait

test("Escape during the first wait closes the dropdown before it opens and keeps the text", async () => {
  const { waits, field, f, s } = make();
  field.setText("needle");
  await until("the wait started", () => waits.sleeping === 1);
  assert.equal(f().isDropdownOpen, false);
  assert.equal(field.escape(), "closedDropdown", "the dropdown the wait would open");
  assert.equal(f().text, "needle", "the text stays");
  waits.fire();
  await until("the run started", () => s().isOpen);
  await settle();
  assert.equal(f().isDropdownOpen, false, "and the dropdown stays closed");
  assert.equal(field.escape(), "cleared", "the second Escape clears");
  assert.equal(f().text, "");
});

test("a second Escape inside the same wait clears and cancels the wait", async () => {
  const { waits, field, f } = make();
  field.setText("needle");
  await until("the wait started", () => waits.sleeping === 1);
  assert.equal(field.escape(), "closedDropdown");
  assert.equal(
    field.escape(),
    "cleared",
    "the wait is still pending, and the second Escape clears",
  );
  assert.equal(f().text, "");
  assert.equal(waits.sleeping, 0, "which cancels the wait");
});

test("Escape under the least length waits for nothing and clears", () => {
  const { field } = make();
  field.setText("n");
  assert.equal(field.escape(), "cleared", "there is no wait, so there is no dropdown to stop");
});

// the field's window goes

test("when the field's window goes the field empties and the search closes", async () => {
  const { field, f, s, typeAndSearch, tell } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("needle", [1]);
  tell([1]);
  field.leave();
  assert.equal(s().isOpen, false, "the run stops and the cache's timer can start");
  assert.equal(f().text, "");
  assert.equal(f().isDropdownOpen, false);
});

test("when the field's window goes a pending wait starts nothing", async () => {
  const { host, waits, field, s } = make();
  field.setText("needle");
  await until("the wait started", () => waits.sleeping === 1);
  field.leave();
  waits.fire();
  await settle();
  assert.equal(
    s().isOpen,
    false,
    "a run that began after the window went would have nothing to close it",
  );
  assert.deepEqual(host.lists, []);
});

test("a field of one scope leaves on Escape where the top bar's clears", () => {
  const { field, f } = make({ scoped: true });
  let left = 0;
  field.onLeave = () => left++;
  field.setChip(IN_THREAD);
  assert.equal(field.escape(), "cleared");
  assert.equal(left, 1);
  assert.deepEqual(f().chip, IN_THREAD, "its chip is its scope, and stays");
});

test("a field that leaves in the middle of a composition is no longer composing (W1 field ledger, c1)", async () => {
  const { waits, field, f } = make({ scoped: true });
  field.setChip(IN_THREAD);
  field.compositionStart();
  field.leave();
  assert.equal(field.isImeKey({ isComposing: false, keyCode: 13 }), false, "its keys are its own");
  field.setText("needle");
  await until("a text typed after is waited for", () => waits.sleeping === 1);
  assert.equal(f().text, "needle");
});

test("new filters restart the run through the field and the other field leaves", async () => {
  const top = make();
  const second = createField(top.search, { scoped: true, clock: new ManualClock() });
  second.other = top.field;
  top.field.other = second;
  let left = 0;
  second.onLeave = () => left++;
  second.setChip(IN_THREAD);
  await top.typeAndSearch("needle");
  left = 0;
  top.field.refilter({ from: [ALICE], since: 5 });
  await until("the run with the filters", () => top.host.lists.length === 2);
  assert.deepEqual(top.host.lists[1], { scope: EVERYWHERE, from: [ALICE], since: 5 });
  assert.equal(left, 1, "the other field left");
  assert.equal(top.s().query, "needle");
});

// two fields over one store

test("the field that starts a run makes the other leave, and the other's search is not closed by its own leaving", async () => {
  const top = make();
  const second = createField(top.search, { clock: new ManualClock() });
  second.other = top.field;
  top.field.other = second;
  let left = 0;
  top.field.onLeave = () => left++;
  await top.typeAndSearch("needle");
  assert.equal(top.s().isOpen, true);
  second.setText("other");
  second.returnPressed();
  assert.equal(left, 1, "the first field left when the second started");
  assert.equal(top.f().text, "", "its text went");
  assert.equal(top.s().query, "other", "the run on screen is the second field's");
  top.field.leave();
  assert.equal(top.s().isOpen, true, "the other field's run is not this one's to close");
});

test("typing while the list is shown keeps the filters of the open search, and a closed search forgets them (U4 cr7)", async () => {
  const { host, waits, search, field, s, typeAndSearch } = make();
  await typeAndSearch("needle");
  // The list's From chip: the same search restarts with a filter.
  search.start("needle", EVERYWHERE, { from: [ALICE], since: 5 });
  field.setText("needles");
  await until("the wait", () => waits.sleeping === 1);
  waits.fire();
  await until("the run of the new text", () => s().query === "needles");
  assert.deepEqual(host.lists.at(-1), { scope: EVERYWHERE, from: [ALICE], since: 5 });
  assert.deepEqual(s().filters, { from: [ALICE], since: 5 });
  assert.equal(field.escape(), "closedDropdown");
  assert.equal(field.escape(), "cleared", "the search closes");
  await typeAndSearch("needle");
  assert.deepEqual(s().filters, { from: [] }, "a new search starts with none");
});

test("the widened list is the run of everywhere over the same text and filters", async () => {
  const { host, field, s, typeAndSearch } = make();
  field.setPlace([IN_A]);
  await typeAndSearch("needle");
  field.choose({ is: "scope", scope: IN_A });
  await until("the channel's run", () => s().scope.is === "channel");
  field.widen();
  await until("everywhere", () => host.lists.at(-1)?.scope.is === "everywhere");
  assert.equal(s().query, "needle");
});

test("a field that is disposed no longer hears the search or runs its wait", async () => {
  const { waits, field, search, s } = make();
  field.setText("needle");
  await until("the wait started", () => waits.sleeping === 1);
  field.dispose();
  assert.equal(waits.sleeping, 0);
  let heard = 0;
  field.subscribe(() => heard++);
  search.start("other", EVERYWHERE);
  assert.equal(heard, 0);
  assert.equal(s().isOpen, true);
});

test("a field is told once a change, and its snapshot stays the same object until then", async () => {
  const { field, f, typeAndSearch } = make();
  const told: string[] = [];
  field.subscribe(() => told.push(f().text));
  const before = f();
  assert.equal(f(), before);
  field.setPlace([IN_A]);
  assert.deepEqual(told, [""], "one notification for one change");
  assert.notEqual(f(), before);
  const after = f();
  assert.equal(f(), after);
  told.length = 0;
  field.setText("n");
  assert.deepEqual(told, ["n"], "one for one key");
  await typeAndSearch("needle");
  assert.ok(told.includes("needle"));
});

// A composition over the key's wait (U3 c5, c6 and cr1 inside an input method)

test("⌘F during a composition begun in a key's wait, committing nothing, leaves the dropdown closed until the next key", async () => {
  const { waits, field, f, s, typeAndSearch } = make();
  await typeAndSearch("ne");
  field.setText("nee");
  field.compositionStart();
  field.requestFocus();
  field.compositionEnd();
  assert.equal(waits.sleeping, 1, "the same key's wait starts again");
  waits.fire();
  await until("the run of nee", () => s().query === "nee");
  assert.equal(f().isDropdownOpen, false);
});

test("the magnifier during a composition begun in a key's wait, committing nothing, leaves the dropdown closed until the next key", async () => {
  const { waits, field, f, s, typeAndSearch } = make({ scoped: true });
  await typeAndSearch("ne");
  field.setText("nee");
  field.compositionStart();
  field.setChip(IN_THREAD);
  field.compositionEnd();
  waits.fire();
  await until("the run of nee in A", () => s().query === "nee" && s().scope.is === "thread");
  assert.equal(f().isDropdownOpen, false);
  assert.deepEqual(s().scope, IN_THREAD, "the wait's run takes the chip's scope");
});

test("Escape in the wait, then the magnifier inside a composition that commits nothing, does not reopen the dropdown", async () => {
  const { waits, field, f, s, typeAndSearch } = make({ scoped: true });
  await typeAndSearch("ne");
  field.setText("nee");
  assert.equal(field.escape(), "closedDropdown");
  field.compositionStart();
  field.setChip(IN_THREAD);
  field.compositionEnd();
  waits.fire();
  await until("the run of nee in A", () => s().query === "nee" && s().scope.is === "thread");
  assert.equal(f().isDropdownOpen, false);
});

test("a chip set during a composition over a run already on screen tells the readers that the dropdown opened", async () => {
  const { field, f, typeAndSearch } = make({ scoped: true });
  field.setChip(IN_THREAD);
  await typeAndSearch("needle");
  field.dismiss();
  let told = 0;
  field.subscribe(() => {
    told++;
    f();
  });
  field.compositionStart();
  field.setChip(IN_THREAD);
  const before = told;
  field.compositionEnd();
  assert.ok(told > before, "the readers are told");
  assert.equal(f().isDropdownOpen, true);
});

test("after a composition over a wait has ended and its wait fired, ⌘F and the magnifier act as outside a wait", async () => {
  const { waits, field, f, s, typeAndSearch } = make({ scoped: true });
  await typeAndSearch("ne");
  field.setText("nee");
  field.compositionStart();
  field.compositionEnd();
  waits.fire();
  await until("the run of nee", () => s().query === "nee");
  assert.equal(f().isDropdownOpen, true);
  field.requestFocus();
  assert.equal(f().isDropdownOpen, true, "⌘F later does not close it");
  field.dismiss();
  field.setChip(IN_THREAD);
  await until("the chip's run", () => s().scope.is === "thread");
  assert.equal(f().isDropdownOpen, true, "the magnifier later opens it at once");
  assert.equal(waits.sleeping, 0);
});
