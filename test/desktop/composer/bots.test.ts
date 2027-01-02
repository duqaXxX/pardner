/**
 * The bot list, the label and the mention button of a channel's composer (composer design 2, 3; #610): the list's filter, the mention a
 * pick or a Space makes anywhere in the text, the one that is made from the start of the text, the display names with their handles, the
 * two kinds of Escape, Backspace, the keys and the button. Design ids (A, B, C, D, F, N1, R1c, R2, R3, Space) are those of the design
 * of the round (`actions/plans/2026-12-23-610-mention-transitions-design.md`, 7).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Caret, Pos } from "../../../app/pages/composer/field/model.ts";
import {
  type BotChoice,
  backspaceAtStart,
  type Cut,
  canMention,
  closePicker,
  type Env,
  edited,
  envOf,
  type Held,
  isPicking,
  listKey,
  matches,
  mention,
  mentionOff,
  move,
  moved,
  pick,
  startMention,
  type Typing,
} from "../../../app/pages/composer/model/bots.ts";
import { canSend, plan } from "../../../app/pages/composer/model/send.ts";
import { emptyReading } from "../../../app/pages/shared/reading/reading.ts";
import {
  CHANNEL_PLACE,
  context,
  conversation,
  devices,
  draft,
  id,
  MINE,
  MINI,
  STUDIO,
  threadPlace,
} from "./rig.ts";
import { START, where, withLabelled, withNames, withProfile } from "./world.ts";

/** Named bots: `studio` read as `alpha`, `mini` as `Mini Dev`, and a third bot known only by its pairing string's label `zeta`. */
function named(): Env {
  let reading = withProfile(conversation(), STUDIO, { name: "alpha" });
  reading = withProfile(reading, MINI, { name: "Mini Dev" });
  return envOf(where(reading, CHANNEL_PLACE, withLabelled(devices(), 5, "zeta")));
}

/** Displayed bots: `studio` is `alpha` shown as `Study`, `mini` is `Mini Dev`. */
function displayed(studioShown = "Study", miniShown?: string): Env {
  let reading = withProfile(conversation(), STUDIO, { name: "alpha" });
  reading = withProfile(reading, MINI, { name: "Mini Dev" });
  reading = withNames(reading, [
    [STUDIO, studioShown],
    ...(miniShown ? [[MINI, miniShown] as const] : []),
  ]);
  return envOf(where(reading));
}

/** Two bots, `mini` and `studio`. */
function plain(): Env {
  return envOf(
    where(
      withProfile(withProfile(conversation(), MINI, { name: "mini" }), STUDIO, { name: "studio" }),
    ),
  );
}

const ZETA = id(5);

/** Where the caret is: a block and an offset in its text; null where no mention can be made (a selection, a code block, a composition). */
type Spot = readonly [number, number] | null;

/** What the field hands the model of blocks `lines`: block 0's line (a line break when a block follows) and the caret. */
function heldOf(lines: readonly string[], spot: Spot): Held {
  const caret: Caret | null =
    spot === null ? null : { block: spot[0], line: lines[spot[0]] ?? "", offset: spot[1] };
  return {
    first: (lines[0] ?? "") + (lines.length > 1 ? "\n" : ""),
    at: caret,
  };
}

const lineSpot = (lines: readonly string[]): Spot => [
  lines.length - 1,
  (lines.at(-1) ?? "").length,
];

/** The field's `Editor.remove`: the two positions leave the blocks, the caret keeps its distance from `to`, in the joined block when it joins. */
function cutLines(lines: readonly string[], spot: Spot, { from, to }: Cut) {
  const joined = (lines[from.b] ?? "").slice(0, from.o) + (lines[to.b] ?? "").slice(to.o);
  const out = [...lines.slice(0, from.b), joined, ...lines.slice(to.b + 1)];
  if (spot === null) return { lines: out, spot };
  const [b, o] = spot;
  const at = (p: Pos): Spot => [p.b, p.o];
  if (b < from.b || (b === from.b && o <= from.o)) return { lines: out, spot };
  if (b < to.b || (b === to.b && o < to.o)) return { lines: out, spot: at(from) };
  if (b === to.b) return { lines: out, spot: [from.b, from.o + o - to.o] as const };
  return { lines: out, spot: [b - (to.b - from.b), o] as const };
}

/**
 * What the controller does with a cut: the field takes it out, the label is put and the draft is read again from what is left (its own
 * state, the one it read, put before: `state` already carries it).
 */
function applied(state: Typing, env: Env): Typing {
  if (!state.cut) return state;
  const lines = state.text.split("\n");
  const out = cutLines(lines, state.at && [state.at.block, state.at.offset], state.cut);
  return applied(
    edited({ ...state, cut: undefined }, out.lines.join("\n"), env, heldOf(out.lines, out.spot)),
    env,
  );
}

/** The field's change to `text` (one block per line), the caret at `at` (the end by default), read by the controller and its cut made. */
const type = (state: Typing, env: Env, text: string, at?: Spot): Typing => {
  const lines = text.split("\n");
  return applied(
    edited(state, text, env, heldOf(lines, at === undefined ? lineSpot(lines) : at)),
    env,
  );
};
/** Types `keys` one at a time after what the field holds, as the field hands each change over. */
const keys = (state: Typing, env: Env, text: string) =>
  [...text].reduce((s, key) => type(s, env, s.text + key), state);
/** A key of the list, its pick made. */
const press = (state: Typing, env: Env, key: Parameters<typeof listKey>[2]) => {
  const result = listKey(state, env, key);
  return { taken: result.taken, state: applied(result.state, env) };
};
const names = (state: Typing, env: Env) => matches(state, env).map((b) => b.name);
const at = (line: string, offset: number, block = 0): Caret => ({ block, line, offset });

test("the bot list filters as the person types", () => {
  const env = named();
  let s = type(START, env, "@");
  assert.deepEqual(names(s, env), ["alpha", "Mini Dev", "zeta"]);
  s = type(s, env, "@MI");
  assert.equal(isPicking(s, env), true);
  assert.deepEqual(names(s, env), ["Mini Dev"], "case-insensitive");
  s = type(s, env, "@e");
  assert.deepEqual(
    names(s, env),
    ["Mini Dev", "zeta"],
    "no name starts with e: the names it is inside",
  );
  s = type(s, env, "@a");
  assert.deepEqual(
    names(s, env),
    ["alpha", "zeta"],
    "the names it starts first, then the names it is inside",
  );
  s = type(s, env, "@mini d");
  assert.equal(isPicking(s, env), true, "a space inside a name keeps the list open");
  assert.deepEqual(names(s, env), ["Mini Dev"]);
  s = type(s, env, "@nobody");
  assert.equal(isPicking(s, env), false, "a name that is no bot's stays text");
  assert.equal(s.label, undefined);
  s = type(s, env, "@ze");
  s = move(s, env, 5);
  assert.equal(s.index, 0, "the arrows stay inside the filtered list");
  const taken = press(s, env, { key: "Tab" });
  assert.equal(taken.taken, true, "Tab picks, as Return does");
  assert.equal(taken.state.label, ZETA);
  assert.equal(taken.state.text, "", "the typed `@ze` goes");
  const zeta = env.bots.find((b) => b.id === ZETA);
  assert.equal(zeta?.shown, "“zeta”", "a label is drawn in quotes, a claim");
});

test("the list is the active bots by name and then id, a removed one is no choice, a bot with no profile has its short id", () => {
  const reading = withProfile(conversation(), STUDIO, { name: "alpha" });
  const env = envOf(where(reading));
  const short = id(MINI).slice(0, 8);
  assert.deepEqual(
    env.bots.map((b) => b.name),
    ["alpha", short].sort(),
  );
  assert.equal(
    env.bots.some((b) => b.id === id(4)),
    false,
  );
  // Digits compare as numbers, as Finder sorts, and two bots of one name are told apart by id.
  const twins = envOf(
    where(
      withProfile(withProfile(conversation(), MINI, { name: "bot10" }), STUDIO, { name: "bot2" }),
    ),
  );
  assert.deepEqual(
    twins.bots.map((b) => b.name),
    ["bot2", "bot10"],
  );
  const same = envOf(
    where(withProfile(withProfile(conversation(), MINI, { name: "x" }), STUDIO, { name: "x" })),
  );
  assert.deepEqual(
    same.bots.map((b) => b.id),
    [id(MINI), id(STUDIO)],
  );
});

test("the list is empty before the device list is read", () => {
  const env = envOf(where(conversation(), CHANNEL_PLACE, null));
  assert.deepEqual(env.bots, []);
  assert.equal(isPicking(type(START, env, "@"), env), false);
});

test("a typed name and a space at the start of the text become the label, and the rest stays the text", () => {
  const env = named();
  const s = type(START, env, "@mini dev fix the test");
  assert.equal(s.label, id(MINI), "the longest name wins");
  assert.equal(s.text, "fix the test", "the rest stays as the text");
  assert.equal(isPicking(s, env), false);
  const d = type(START, env, "@ZETA\tgo");
  assert.equal(d.label, ZETA, "a label's name, any case, any whitespace after it");
  assert.equal(d.text, "go");
  const e = type(START, env, "@alphabet soup");
  assert.equal(e.label, undefined, "a name is whole: alphabet is not alpha");
  assert.equal(e.text, "@alphabet soup");
});

test("two bots of one name make no label", () => {
  const twins: BotChoice[] = [
    { id: id(MINI), name: "twin", shown: "twin" },
    { id: id(STUDIO), name: "Twin", shown: "Twin" },
  ];
  assert.equal(mention("@twin hi", twins), undefined);
  const one = [twins[0] as BotChoice];
  assert.deepEqual(mention("@twin hi", one), { bot: id(MINI), end: 6 }, "the name and one space");
  assert.equal(mention("\u0301@twin hi", one), undefined, "an @ with a mark before it is none");
  const plainText = type(START, displayed("Twin", "twin"), "@twin hi");
  assert.equal(plainText.label, undefined);
  assert.equal(plainText.text, "@twin hi");
});

test("in a thread @ is plain text", () => {
  const env = envOf(where(conversation(), threadPlace(MINE)));
  const s = type(START, env, "@mini hi");
  assert.equal(s.label, undefined);
  assert.equal(s.text, "@mini hi");
  assert.equal(isPicking(type(START, env, "@"), env), false);
});

test("the list names a bot by its display name with its handle beside it, and @ matches both", () => {
  const env = displayed();
  const s = type(START, env, "@");
  assert.deepEqual(names(s, env), ["Mini Dev", "Study"]);
  assert.deepEqual(
    matches(s, env).map((b) => b.handle),
    [undefined, "alpha"],
    "the handle shows only where the display name hides it",
  );
  assert.deepEqual(names(type(s, env, "@alp"), env), ["Study"], "the handle starts with it");
  assert.deepEqual(names(type(s, env, "@stu"), env), ["Study"], "the display name starts with it");
  const byHandle = type(START, env, "@alpha go");
  assert.equal(byHandle.label, id(STUDIO), "a whole handle makes the label, which is the bot's id");
  assert.equal(byHandle.text, "go");
  assert.equal(type(START, env, "@study go").label, id(STUDIO));
});

test("a word that matches two bots makes no label and the list shows both with their handles", () => {
  // One bot's display name is the other's handle.
  const env = displayed("Mini Dev");
  const s = type(START, env, "@Mini Dev go");
  assert.equal(s.label, undefined, "two bots match: nothing is chosen for the person");
  assert.equal(s.text, "@Mini Dev go");
  const both = type(START, env, "@mini");
  assert.deepEqual(
    matches(both, env).map((b) => b.id),
    [id(MINI), id(STUDIO)],
    "both are listed",
  );
  assert.deepEqual(
    new Set(matches(both, env).flatMap((b) => (b.handle ? [b.handle] : []))),
    new Set(["alpha"]),
  );
});

test("a name that starts a longer one waits for the next key", () => {
  const reading = withProfile(withProfile(conversation(), STUDIO, { name: "mini" }), MINI, {
    name: "mini dev",
  });
  const env = envOf(where(reading));
  const long = keys(START, env, "@mini dev fix it");
  assert.equal(long.label, id(MINI), "the space after `mini` is still the start of a longer name");
  assert.equal(long.text, "fix it");
  const short = keys(START, env, "@mini hello");
  assert.equal(short.label, id(STUDIO), "`mini` alone, once the next key leaves no longer name");
  assert.equal(short.text, "hello");
});

test("Escape keeps a typed name as text and the list closed until the @ goes", () => {
  const env = named();
  let s = type(START, env, "@al");
  s = closePicker(s);
  s = keys(s, env, "pha is down again");
  assert.equal(s.label, undefined, "after Escape the @name is text for people");
  assert.equal(s.text, "@alpha is down again");
  let t = type(START, env, "@m");
  t = closePicker(t);
  assert.equal(isPicking(t, env), false);
  t = type(t, env, "@mi");
  assert.equal(isPicking(t, env), false, "typing on after Escape does not reopen it");
  t = type(t, env, "");
  t = type(t, env, "@");
  assert.equal(isPicking(t, env), true, "a new @ opens it again");
});

test("the list opens and closes by the rules", () => {
  const env = named();
  assert.equal(isPicking(type(START, env, "@"), env), true, "an @ at the start");
  assert.equal(isPicking(type(START, env, "a@b"), env), false, "an @ inside a word is text");
  assert.equal(isPicking(type(START, env, "me@al"), env), false, "an email address is text");
  assert.equal(isPicking(type(START, env, "hi @"), env), true, "an @ after a space");
  assert.equal(isPicking(type(START, env, "hi @al"), env), true);
  assert.equal(isPicking(type(START, env, "hi\u00A0@al"), env), true, "any white space is one");
  assert.equal(isPicking(type(START, env, "@al x"), env), false, "a space once no name starts so");
  assert.equal(isPicking(type(START, env, "@qq"), env), false, "no bot matches");
  assert.equal(
    isPicking(type(START, env, "@mini d"), env),
    true,
    "a space while a bot word starts with it",
  );
  assert.equal(isPicking(type(START, env, "@mini x"), env), false, "a space once none does");
  const empty = envOf(
    where(conversation(), CHANNEL_PLACE, { ...devices(), rows: devices().rows.slice(0, 1) }),
  );
  assert.equal(isPicking(type(START, empty, "@"), empty), false, "no bot to list");
  assert.equal(
    isPicking(type(START, env, "@\u0301x"), env),
    false,
    "an @ with a mark on it is another character",
  );
  assert.equal(
    isPicking(type(START, env, "ok @\u0301"), env),
    false,
    "a mark on an @ after a space too",
  );
});

test("the list is for the @word the caret is in, filtered by what stands before the caret, on the line the caret is in", () => {
  const env = named();
  const where_ = (text: string, offset: number) => type(START, env, text, [0, offset]);
  assert.equal(isPicking(where_("fix @al it", 7), env), true, "the caret at the end of the word");
  assert.deepEqual(names(where_("fix @al it", 7), env), ["alpha"]);
  assert.deepEqual(
    names(where_("fix @al it", 5), env),
    ["alpha", "Mini Dev", "zeta"],
    "only what is before the caret filters",
  );
  assert.deepEqual(
    pick(where_("fix @al it", 6), env, id(STUDIO)).cut,
    { from: { b: 0, o: 4 }, to: { b: 0, o: 6 } },
    "the rest of the word stays: `al` is not the whole name",
  );
  assert.equal(isPicking(where_("fix @al it", 3), env), false, "before the @: no list");
  assert.equal(isPicking(where_("fix @al it", 10), env), false, "past a space, a name is none");
  assert.equal(isPicking(where_("@a and @al", 10), env), true, "the nearest @ before the caret");
  assert.equal(isPicking(where_("fix @al", 7), env), true, "the end of the text");
  // The block the caret is in: a first block holding an @ is another line.
  assert.equal(isPicking(type(START, env, "@al\n@", [1, 1]), env), true);
  assert.equal(isPicking(type(START, env, "@al\nx", [1, 1]), env), false);
  // No caret to speak of: a selection, a code block, a composition.
  assert.equal(isPicking(type(START, env, "fix @al", null), env), false);
  // A thread and the panel's own label.
  const thread = envOf(where(conversation(), threadPlace(MINE)));
  assert.equal(isPicking(type(START, thread, "fix @al"), thread), false);
  const labelled = { ...type(START, env, "@alpha go"), text: "x @a", at: at("x @a", 4) };
  assert.equal(isPicking(labelled, env), true, "a bot named: a second mention replaces it");
  assert.equal(isPicking(labelled, { ...env, panel: true }), false, "the panel's bot stays");
});

test("a mention mid-text is picked, and its @name goes with one space so that none is doubled", () => {
  const env = named();
  const s = type(START, env, "fix @al it", [0, 7]);
  const picked = listKey(s, env, { key: "Enter" });
  assert.equal(picked.taken, true);
  assert.equal(picked.state.label, id(STUDIO));
  assert.deepEqual(
    picked.state.cut,
    { from: { b: 0, o: 4 }, to: { b: 0, o: 8 } },
    "`@al` and the space after it",
  );
  const done = applied(picked.state, env);
  assert.equal(done.text, "fix it");
  assert.deepEqual(done.at, at("fix it", 4), "the caret stays where the mention stood");
  assert.equal(isPicking(done, env), false);
  // At the end of the text nothing follows: the space before it stays for the next word.
  const end = listKey(type(START, env, "fix @al"), env, { key: "Tab" });
  assert.deepEqual(end.state.cut, { from: { b: 0, o: 4 }, to: { b: 0, o: 7 } });
  assert.equal(applied(end.state, env).text, "fix ");
  // At the start of a line.
  const first = listKey(type(START, env, "@al fix", [0, 3]), env, { key: "Enter" });
  assert.deepEqual(first.state.cut, { from: { b: 0, o: 0 }, to: { b: 0, o: 4 } });
  const lineTwo = type(START, env, "one\n@al two", [1, 3]);
  assert.deepEqual(
    pick(lineTwo, env, id(STUDIO)).cut,
    { from: { b: 1, o: 0 }, to: { b: 1, o: 4 } },
    "a line after a break",
  );
  // Picking from the list with the pointer is the same.
  assert.deepEqual(pick(s, env, id(MINI)).cut, { from: { b: 0, o: 4 }, to: { b: 0, o: 8 } });
  assert.equal(pick(s, env, id(MINI)).label, id(MINI));
});

test("invariant 1: a typed `@name ` anywhere but the start of the text makes no label", () => {
  const env = named();
  // Typed mid-text, caret after the space, then more.
  const typed = type(START, env, "fix @alpha it", [0, 11]);
  assert.equal(typed.label, undefined);
  assert.equal(typed.text, "fix @alpha it");
  assert.equal(type(START, env, "fix @alpha ").label, undefined, "at the end of a text too");
  // A paste holding one mid-text.
  const pasted = type(START, env, "see @mini dev fix it");
  assert.equal(pasted.label, undefined);
  assert.equal(pasted.text, "see @mini dev fix it");
  // A typed name is whole, and an email address holds none.
  assert.equal(type(START, env, "x @alphabet y").label, undefined);
  assert.equal(type(START, env, "me@alpha now").label, undefined, "an @ inside a word");
  // A thread keeps `@` as text, at the start too.
  const thread = envOf(where(conversation(), threadPlace(MINE)));
  assert.equal(type(START, thread, "@mini it").label, undefined);
  // The second line of a text that starts with `@mini` is not the start's line.
  const second = type(START, env, "hello\n@alpha go");
  assert.equal(second.label, undefined);
  assert.equal(second.text, "hello\n@alpha go");
});

test("a second mention replaces the label by a pick or a Space, rule 4 stays off while a label is set, the panel's own is never replaced", () => {
  const env = named();
  const first = type(START, env, "@alpha go");
  assert.equal(first.label, id(STUDIO));
  const again = type(first, env, "go @mini dev ok");
  assert.equal(again.label, id(STUDIO), "a typed `@name ` after text is text");
  const space = press(type(first, env, "go @mini dev"), env, { key: " " });
  assert.equal(space.state.label, id(MINI), "Space after the whole name picks it");
  assert.equal(space.state.text, "go ");
  const bymouse = applied(pick(type(first, env, "go @a"), env, id(MINI)), env);
  assert.equal(bymouse.label, id(MINI));
  assert.equal(bymouse.text, "go ");
  const startOnly = type(first, env, "@mini dev ok");
  assert.equal(startOnly.label, id(STUDIO), "rule 4 is off with a label");
  const panel = { ...env, panel: true };
  assert.equal(type(first, panel, "@mini dev ok").label, id(STUDIO));
  assert.equal(isPicking(type(first, panel, "go @a"), panel), false, "the panel's bot stays");
});

test("Escape keeps the text and the list closed for that @, a move to another @ opens it", () => {
  const env = named();
  let s = type(START, env, "fix @al", [0, 7]);
  s = listKey(s, env, { key: "Escape" }).state;
  assert.equal(s.text, "fix @al", "the text stays");
  assert.equal(isPicking(s, env), false);
  s = type(s, env, "fix @alp", [0, 8]);
  assert.equal(isPicking(s, env), false, "typing on does not reopen it");
  s = moved(s, at("fix @alp", 2));
  s = moved(s, at("fix @alp", 8));
  assert.equal(isPicking(s, env), true, "the caret left the @word and came back");
  let t = type(START, env, "fix @al", [0, 7]);
  t = closePicker(t);
  t = type(t, env, "fix @", [0, 5]);
  assert.equal(isPicking(t, env), true, "a lone @ again is a new one");
});

test("a move of the caret changes what the list is for, and keeps the highlighted bot while the word is the same", () => {
  const env = named();
  let s = type(START, env, "fix @", [0, 5]);
  s = move(s, env, 1);
  assert.equal(s.index, 1);
  assert.equal(moved(s, at("fix @", 5)).index, 1, "the same word");
  assert.equal(moved(s, at("fix @", 2)).index, 0, "another place");
  assert.equal(isPicking(moved(s, at("fix @", 2)), env), false);
  assert.equal(isPicking(moved(s, null), env), false, "a selection has none");
});

test("a pick makes the label in front of the text and Backspace at the start removes it", () => {
  const reading = withProfile(conversation(), STUDIO, { name: "alpha" });
  const env = envOf(where(reading));
  let s = type(START, env, "@");
  s = move(s, env, 1);
  assert.equal(s.index, 1);
  s = press(s, env, { key: "Enter" }).state;
  assert.equal(
    s.label,
    id(STUDIO),
    "Return picks the highlighted one: the short id of mini sorts before `alpha`",
  );
  assert.equal(s.text, "");
  assert.equal(isPicking(s, env), false);
  assert.deepEqual(backspaceAtStart(s, env), { removed: true, state: { ...s, label: undefined } });
  assert.equal(backspaceAtStart({ ...s, label: undefined }, env).removed, false);
  const panel = { ...env, panel: true };
  assert.equal(backspaceAtStart(s, panel).removed, false, "the panel's label is its bot's");
  assert.equal(pick(START, env, id(MINI)), START, "no list is open: nothing");
});

test("the keys of the list: Return, Tab pick; Escape closes and keeps the text; Up and Down move without wrapping", () => {
  const env = named();
  const open = type(START, env, "@");
  const down = (s: Typing) => listKey(s, env, { key: "ArrowDown" });
  const up = (s: Typing) => listKey(s, env, { key: "ArrowUp" });
  assert.equal(up(open).state.index, 0, "no wrapping above");
  const one = down(open);
  assert.deepEqual([one.taken, one.state.index], [true, 1]);
  const last = down(down(down(open).state).state);
  assert.equal(last.state.index, 2, "no wrapping below");
  assert.equal(up(last.state).state.index, 1);
  const escaped = listKey(one.state, env, { key: "Escape" });
  assert.equal(escaped.taken, true);
  assert.equal(escaped.state.text, "@", "the text stays");
  assert.equal(isPicking(escaped.state, env), false);
  assert.equal(
    listKey(open, env, { key: "Enter" }).state.label,
    env.bots[0]?.id,
    "the first is highlighted",
  );
  // Not the list's: shift, marked text of an input method, a key with the list closed, and Right, which takes the suggestion only.
  assert.equal(listKey(open, env, { key: "Enter", shift: true }).taken, false);
  assert.equal(listKey(open, env, { key: "Enter", marked: true }).taken, false);
  assert.equal(listKey(open, env, { key: "Tab", shift: true }).taken, false);
  assert.equal(listKey(open, env, { key: "ArrowDown", marked: true }).taken, false);
  assert.equal(listKey(open, env, { key: "ArrowRight" }).taken, false);
  // Shift with Up or Down extends the selection in the field.
  for (const key of ["ArrowUp", "ArrowDown"] as const) {
    const shifted = listKey(open, env, { key, shift: true });
    assert.deepEqual([shifted.taken, shifted.state], [false, open], key);
  }
  assert.equal(
    listKey(open, env, { key: "Escape", shift: true }).taken,
    true,
    "Shift-Escape closes",
  );
  const closed = type(START, env, "hello");
  for (const key of ["Enter", "Tab", "Escape", "ArrowUp", "ArrowDown", " "] as const)
    assert.equal(listKey(closed, env, { key }).taken, false, key);
});

test("Return picks while the list is open, so nothing is sent; after a pick it sends", () => {
  const reading = withProfile(conversation(), STUDIO, { name: "alpha" });
  const where_ = where(reading);
  const env = envOf(where_);
  let s = keys(START, env, "@al");
  assert.equal(s.text, "@al");
  assert.equal(isPicking(s, env), true);
  const open = context(CHANNEL_PLACE, { reading, busy: { picking: isPicking(s, env) } });
  assert.equal(canSend(open, draft(s.text)), false, "Return picks the highlighted bot there");
  s = press(s, env, { key: "Enter" }).state;
  s = type(s, env, "run it");
  const after = context(CHANNEL_PLACE, { reading, busy: { picking: isPicking(s, env) } });
  assert.equal(canSend(after, draft(s.text, { label: s.label })), true);
  const made = plan(after, draft(s.text, { label: s.label }));
  assert.equal(
    made.is === "send" && made.message.is,
    "prompt",
    "the label is the bot, a prompt to it",
  );
  assert.equal(made.is === "send" && made.message.is === "prompt" && made.message.bot, id(STUDIO));
});

test("the mention button types an @ at the caret, with a space before it where a word ends, in a channel with a bot to choose", () => {
  const env = envOf(where());
  const text = (t: string, offset = t.length): Typing => ({
    ...START,
    text: t,
    at: at(t, offset),
  });
  assert.equal(canMention(text(""), env), true);
  assert.equal(startMention(text(""), env), "@", "nothing before the caret");
  assert.equal(canMention(text("hello"), env), true, "a text no longer turns it off");
  assert.equal(startMention(text("hello"), env), " @", "a word ends at the caret");
  assert.equal(startMention(text("hello "), env), "@", "a space before the caret");
  assert.equal(
    startMention({ ...START, text: "a\nb", at: at("b", 0, 1) }, env),
    "@",
    "a line start",
  );
  assert.equal(startMention(text("hello \u00A0"), env), "@", "any white space");
  assert.equal(startMention(text("a\uFFFC"), env), " @", "a chip is no space");
  assert.equal(startMention(text("hello", 0), env), "@", "the caret at the start of a text");
  const labelled = { ...text("hello"), label: id(MINI) };
  assert.equal(canMention(labelled, env), true, "a second mention replaces the label");
  assert.equal(canMention(labelled, { ...env, panel: true }), false, "the panel's bot stays");
  assert.equal(canMention({ ...text("hello"), at: null }, env), false, "no caret to type at");
  assert.equal(canMention(START, env), false, "no caret read yet");
  const thread = envOf(where(conversation(), threadPlace(MINE)));
  assert.equal(canMention(text(""), thread), false, "an @ in a thread is plain text");
  assert.equal(startMention(text(""), thread), undefined);
  const unread = envOf(where(conversation(), CHANNEL_PLACE, null));
  assert.equal(canMention(text(""), unread), false);
  const noBot = envOf(
    where(emptyReading(), CHANNEL_PLACE, { ...devices(), rows: devices().rows.slice(0, 1) }),
  );
  assert.equal(canMention(text(""), noBot), false);
  assert.equal(startMention(text(""), noBot), undefined);
});

test("a mention button that is off says why; it says nothing while it is on or while the composer takes no text", () => {
  const env = envOf(where());
  const typing: Typing = { ...START, text: "hello", at: at("hello", 5) };
  const thread = envOf(where(conversation(), threadPlace(MINE)));
  assert.equal(mentionOff(typing, env), undefined);
  assert.equal(mentionOff(typing, thread), "In a thread, @ is plain text");
  assert.equal(mentionOff(typing, { ...thread, ready: false }), "In a thread, @ is plain text");
  assert.equal(mentionOff(typing, { ...env, ready: false }), "");
  assert.equal(
    mentionOff({ ...typing, label: id(MINI) }, { ...env, panel: true }),
    "This message goes to the bot of this list",
  );
  assert.equal(mentionOff(typing, { ...env, bots: [] }), "No bot to mention in this channel");
  assert.equal(mentionOff({ ...typing, at: null }, env), "@ mentions no bot where the caret is");
});

test("a mention cuts the name and the space and nothing after them", () => {
  const env = named();
  const text = "@alpha a\uFFFCb\uFFFC";
  const s = edited(START, text, env, heldOf([text], lineSpot([text])));
  assert.equal(s.label, id(STUDIO));
  assert.deepEqual(s.cut, { from: { b: 0, o: 0 }, to: { b: 0, o: 7 } });
  assert.equal(s.text, text, "the text is the field's, kept whole");
});

// MARK: the design of #610 (7): the Space, the cut, the start's rule 4 and the two kinds of Escape

test("Space: a pick when the whole @word before the caret is one bot's name or handle, else the field's own", () => {
  const env = named();
  const space = (s: Typing) => press(s, env, { key: " " });
  const picked = space(type(START, env, "fix @alpha"));
  assert.equal(picked.taken, true);
  assert.equal(picked.state.label, id(STUDIO));
  assert.equal(
    picked.state.text,
    "fix ",
    "the name goes, the space before it stays, none is typed",
  );
  assert.equal(space(type(START, env, "fix @ALPHA")).state.label, id(STUDIO), "any case");
  assert.equal(space(type(START, env, "fix @zeta")).state.label, ZETA, "a label's name");
  const handle = displayed();
  assert.equal(
    press(type(START, handle, "fix @alpha"), handle, { key: " " }).state.label,
    id(STUDIO),
    "the handle of a bot",
  );
  assert.equal(space(type(START, env, "fix @al")).taken, false, "a part of a name is text");
  assert.equal(space(type(START, env, "fix @")).taken, false, "a lone @");
  assert.equal(space(type(START, env, "fix @nobody")).taken, false);
  // Two bots with one word make no pick; a name with a space in it keeps the Space for itself.
  const twins = displayed("Mini Dev");
  assert.equal(press(type(START, twins, "fix @Mini Dev"), twins, { key: " " }).taken, false);
  assert.equal(space(type(START, env, "fix @mini")).taken, false, "`Mini Dev` is a name");
  assert.equal(space(type(START, env, "fix @mini dev")).state.label, id(MINI), "whole name");
  // The caret inside the word, the list closed, Shift+Space and a label already set.
  assert.equal(space(type(START, env, "fix @alpha it", [0, 7])).taken, false, "caret inside");
  const end = space(type(START, env, "fix @alpha it", [0, 10]));
  assert.equal(
    end.state.text,
    "fix it",
    "the caret at the end of the word, a space follows: it goes",
  );
  assert.equal(space(closePicker(type(START, env, "fix @alpha"))).taken, false, "Escape closed it");
  assert.equal(
    listKey(type(START, env, "fix @alpha"), env, { key: " ", shift: true }).taken,
    false,
    "Shift+Space is the field's",
  );
  const labelled = space(type(type(START, env, "@alpha go"), env, "go @zeta"));
  assert.equal(labelled.state.label, ZETA, "a second mention replaces the label");
  // At the start the Space picks too, and the text is empty.
  const first = space(type(START, env, "@alpha"));
  assert.deepEqual([first.state.label, first.state.text], [id(STUDIO), ""]);
  // Space picks the bot whose name was typed, Return the highlighted one.
  const down = move(type(START, env, "@alpha"), env, 1);
  assert.equal(space(down).state.label, id(STUDIO), "Space is not the highlighted bot's");
  assert.equal(
    press(down, env, { key: "Enter" }).state.label,
    id(STUDIO),
    "alpha is the only match",
  );
});

test("Space: the whole @word is the name, `@mini dev` is not `@mini`, and the caret is at the end of its word", () => {
  const reading = withProfile(withProfile(conversation(), STUDIO, { name: "mini" }), MINI, {
    name: "mini devx",
  });
  const env = envOf(where(reading));
  const s = type(START, env, "fix @mini dev");
  assert.equal(isPicking(s, env), true, "`mini devx` goes on from it");
  assert.equal(listKey(s, env, { key: " " }).taken, false, "no pick of `mini` for `@mini dev`");
  const plainEnv = plain();
  // The caret before a character that is no white space, no chip and no end: it is inside a word.
  const inside = type(START, plainEnv, "fix @mini", [0, 9]);
  const wordy = type(inside, plainEnv, "fix @minix", [0, 9]);
  assert.equal(listKey(wordy, plainEnv, { key: " " }).taken, false, "`@mini|x`");
  const chip = type(inside, plainEnv, "fix @mini\uFFFC", [0, 9]);
  assert.equal(listKey(chip, plainEnv, { key: " " }).taken, true, "a chip ends the word");
});

test("Space: a name that starts a longer one is text, the list goes on", () => {
  const reading = withProfile(withProfile(conversation(), STUDIO, { name: "mini" }), MINI, {
    name: "mini dev",
  });
  const env = envOf(where(reading));
  const s = type(START, env, "fix @mini");
  assert.equal(listKey(s, env, { key: " " }).taken, false);
  assert.equal(isPicking(s, env), true);
  assert.equal(
    isPicking(type(s, env, "fix @mini "), env),
    true,
    "the space is typed, the list stays",
  );
});

test("B: the cut of a pick reaches past the caret only for the picked bot's whole name", () => {
  const env = plain();
  /** Picks `bot` with the caret at `offset` of one line, as the list opened for it. */
  const pickIn = (text: string, offset: number, bot = id(MINI)) =>
    applied(pick(type(START, env, text, [0, offset]), env, bot), env);
  assert.equal(pickIn("please @mi fix it", 10).text, "please fix it", "the owner's `fix` stays");
  assert.equal(pickIn("fix @studio it", 7, id(STUDIO)).text, "fix it", "the whole name goes");
  assert.equal(pickIn("@mifix", 3).text, "fix", "no bot `mifix`: the word after the caret stays");
  assert.equal(
    pickIn("fix @studio, now", 7, id(STUDIO)).text,
    "fix udio, now",
    "punctuation: not the name",
  );
  assert.equal(pickIn("fix @STUDIO it", 7, id(STUDIO)).text, "fix it", "any case");
  assert.equal(
    pickIn("fix @mi it", 7).text,
    "fix it",
    "the white space after the cut goes with it",
  );
  // A chip ends the word and stays.
  assert.equal(pickIn("fix @mi\uFFFCz", 7).text, "fix \uFFFCz");
  assert.equal(pickIn("fix @studio\uFFFCz", 7, id(STUDIO)).text, "fix \uFFFCz");
  // An astral character before it: offsets are UTF-16 units.
  assert.equal(pickIn("\u{1F600} @st it", 6, id(STUDIO)).text, "\u{1F600} it");
  // A name with a space in it: the word has a space, so the cut stops at the caret.
  const dev = named();
  const mini = type(START, dev, "@mini fix", [0, 6]);
  assert.equal(isPicking(mini, dev), true);
  const out = applied(pick(mini, dev, id(MINI)), dev);
  assert.equal(out.text, "fix", "`@mini ` goes, `fix` stays");
  assert.equal(out.label, id(MINI));
});

test("C: the start's rule reads block 0's own line: a line break ends the name, and the cut takes it", () => {
  const env = plain();
  const s = type(START, env, "@mini\nfix it");
  assert.equal(s.label, id(MINI));
  assert.equal(s.text, "fix it");
  assert.deepEqual(s.at, at("fix it", 6), "the caret kept its place in the joined block");
  const long = type(START, env, "@mini fix\nmore");
  assert.deepEqual(
    [long.label, long.text],
    [id(MINI), "fix\nmore"],
    "a block follows: the line break is not cut",
  );
  const second = type(START, env, "hello\n@mini fix");
  assert.equal(second.label, undefined, "only block 0's line is the start's");
  const dev = named();
  const typed = type(START, dev, "@mini dev\nfix");
  assert.deepEqual([typed.label, typed.text], [id(MINI), "fix"]);
});

test("the start's rule is a text that starts with `@`, whatever the caret is", () => {
  const env = plain();
  const far = type(START, env, "@mini fix it", [0, 12]);
  assert.deepEqual([far.label, far.text], [id(MINI), "fix it"]);
  const inList = type(START, env, "- @mini fix", [0, 4]);
  assert.equal(inList.label, undefined, "the Markdown starts with `- `");
  const text = "**@mini** fix";
  const marked = edited(START, text, env, { first: "@mini fix", at: at("@mini fix", 9) });
  assert.equal(marked.label, undefined, "the Markdown starts with `**`");
  const mark = edited(START, "@\u0301mini fix", env, {
    first: "@\u0301mini fix",
    at: at("@\u0301mini fix", 9),
  });
  assert.equal(mark.label, undefined, "a mark on the `@` makes another character");
});

test("A: Escape on the start's @ is its own, and an Escape on a later @ does not release it", () => {
  const env = plain();
  let s = type(START, env, "@stu");
  s = closePicker(s);
  assert.equal(s.closed, true);
  s = type(s, env, "@studio is down, ping @mi");
  assert.equal(isPicking(s, env), true, "the list opens for the later `@mi`");
  const open = s;
  s = closePicker(s);
  assert.equal(s.closed, true, "the start's Escape is kept");
  assert.notEqual(s.closedAt, undefined, "the later one has its own");
  const picked = pick(open, env, id(MINI));
  assert.deepEqual(
    [picked.closed, picked.closedAt],
    [true, undefined],
    "a pick of a later @ keeps the start's Escape: the text still starts with the `@` the owner declined",
  );
  const first = applied(pick(type(START, env, "@mi"), env, id(MINI)), env);
  assert.equal(first.closed, false, "a pick of the text's first @ starts the list over");
  s = type(s, env, "@studio is down, ping @mi!");
  assert.equal(s.label, undefined);
  assert.equal(s.text, "@studio is down, ping @mi!");
});

test("F: the start's Escape ends when the text stops starting with `@` and when the first line is a fresh lone `@`", () => {
  const env = plain();
  let s = closePicker(type(START, env, "@mini"));
  for (const text of ["@min", "@mi", "@m"]) s = type(s, env, text);
  assert.equal(isPicking(s, env), false, "Backspace down to `@m`: still closed");
  s = type(s, env, "@");
  assert.equal(isPicking(s, env), true, "a lone `@` that was not one is a new one");
  s = keys(s, env, "studio ");
  assert.deepEqual([s.label, s.text], [id(STUDIO), ""], "as at 2068d83c");
  // Select all then `@`: the whole text becomes a lone `@`.
  const all = type(closePicker(type(START, env, "@mini")), env, "@");
  assert.equal(isPicking(all, env), true);
  // A lone `@` that stays lone (a second block begins) is no new one: the Escape holds.
  const kept = type(closePicker(type(START, env, "@")), env, "@\n");
  assert.equal(kept.closed, true);
  // The text no longer starts with `@`: the Escape goes.
  let t = closePicker(type(START, env, "@mi"));
  t = type(t, env, "x");
  t = type(t, env, "@mi");
  assert.equal(isPicking(t, env), true);
});

test("N1: an edit of the start's typed part that leaves a word behind keeps the Escape", () => {
  const env = plain();
  let s = closePicker(type(START, env, "@Stu"));
  s = type(s, env, "@Studio is down");
  assert.equal(s.closed, true);
  // The caret after `@S`: Backspace leaves `@tudio is down`, then `s` is typed.
  s = type(s, env, "@tudio is down", [0, 1]);
  assert.equal(s.closed, true, "a word is left behind: the Escape holds");
  s = type(s, env, "@studio is down", [0, 2]);
  assert.equal(s.label, undefined, "the Escaped text is not turned into a label");
  assert.equal(s.text, "@studio is down");
  // A doubled-letter typo: one Backspace.
  let t = closePicker(type(START, env, "@Sstudio is down", [0, 2]));
  t = type(t, env, "@studio is down", [0, 1]);
  assert.equal(t.label, undefined);
  assert.equal(t.text, "@studio is down");
});

test("R2: Backspace down to `@` in the first line of two keeps no Escape, as in a text of one block", () => {
  const env = plain();
  let s = closePicker(type(START, env, "@stu\nmore", [0, 4]));
  for (const [text, offset] of [
    ["@st\nmore", 3],
    ["@s\nmore", 2],
  ] as const)
    s = type(s, env, text, [0, offset]);
  assert.equal(isPicking(s, env), false, "`@s` is still the Escaped word");
  s = type(s, env, "@\nmore", [0, 1]);
  s = type(s, env, "@m\nmore", [0, 2]);
  assert.equal(isPicking(s, env), true, "the line became a lone `@`: a new one");
});

test("R3: a caret move never clears the start's Escape", () => {
  const env = plain();
  let s = closePicker(type(START, env, "@studio"));
  s = type(s, env, "@studio is down\nmore", [1, 4]);
  s = moved(s, at("more", 2, 1));
  assert.equal(s.closed, true, "a caret in another block");
  s = moved(s, null);
  assert.equal(s.closed, true, "no caret");
  s = type(s, env, "@studio is down\nmoxre", [1, 3]);
  assert.equal(s.label, undefined, "the Escaped `@studio ` is not made a label");
  assert.equal(s.text, "@studio is down\nmoxre");
});

test("R1: an @ in a list item is not the start: it takes the other Escape, and it holds", () => {
  const env = plain();
  // `- @stu`: the Markdown starts with `- `, the block's text with `@`.
  let s = edited(START, "- @stu", env, { first: "@stu", at: at("@stu", 4) });
  assert.equal(isPicking(s, env), true);
  s = closePicker(s);
  assert.equal(s.closed, false, "not the start's Escape");
  assert.deepEqual(s.closedAt, { block: 0, head: "" });
  s = edited(s, "- @studio ", env, { first: "@studio ", at: at("@studio ", 8) });
  assert.equal(s.label, undefined, "rule 4 needs the Markdown to start with `@`");
  s = edited(s, "- @studio", env, { first: "@studio", at: at("@studio", 7) });
  assert.equal(isPicking(s, env), false, "the list stays closed");
});

test("R1c: a marked first `@` is not the start either", () => {
  const env = plain();
  // `**@stu**`: Markdown starts with `**`.
  let s = edited(START, "**@stu**", env, { first: "@stu", at: at("@stu", 4) });
  assert.equal(isPicking(s, env), true);
  s = closePicker(s);
  s = edited(s, "**@stud**", env, { first: "@stud", at: at("@stud", 5) });
  assert.equal(isPicking(s, env), false, "stays closed");
});

test("3: a null caret keeps both Escapes; a caret in another @word or none clears the later one", () => {
  const env = plain();
  const start = closePicker(type(START, env, "@mi"));
  const kept = moved(start, null);
  assert.equal(kept.closed, true);
  assert.equal(moved(kept, at("@mi", 3)).closed, true, "and the caret comes back to it");
  let later = type(START, env, "fix @mi", [0, 7]);
  later = closePicker(later);
  assert.notEqual(later.closedAt, undefined);
  assert.notEqual(moved(later, null).closedAt, undefined, "a composition does not forget it");
  assert.notEqual(moved(later, at("fix @mi", 7)).closedAt, undefined, "the same @word");
  assert.equal(moved(later, at("fix @mi", 2)).closedAt, undefined, "no @word");
  assert.equal(moved(later, at("fix @mi and @st", 15)).closedAt, undefined, "another @word");
  // The first `@` Escaped, Cmd+Backspace takes the line, a new `@` opens.
  let s = closePicker(type(START, env, "@mi"));
  s = type(s, env, "");
  s = type(s, env, "@");
  assert.equal(isPicking(s, env), true);
  // A second `@word` after an Escaped first one opens.
  let t = closePicker(type(START, env, "@mi"));
  t = type(t, env, "@mi and @st");
  assert.equal(isPicking(t, env), true);
});

test("a mention button's @ opens the list at the caret, a chip before the word is no white space", () => {
  const env = plain();
  const typed = type(START, env, "fix \uFFFC@", [0, 6]);
  assert.equal(isPicking(typed, env), false, "an @ right after a chip is no word start");
});
