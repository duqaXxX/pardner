/**
 * The bot list, the label and the mention button of a channel's composer (composer design 2, 3): cases of Swift's `ComposerModelTests` for the
 * list's filter, the typed mention, the display names with their handles, Escape, Backspace, the keys and the button.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type BotChoice,
  backspaceAtStart,
  canMention,
  closePicker,
  type Env,
  edited,
  envOf,
  isPicking,
  listKey,
  matches,
  mention,
  move,
  pick,
  START,
  startMention,
  type Typing,
} from "../../../desktop/pages/composer/model/bots.ts";
import { canSend, plan } from "../../../desktop/pages/composer/model/send.ts";
import { emptyReading } from "../../../desktop/pages/shared/reading/reading.ts";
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
import { where, withLabelled, withNames, withProfile } from "./world.ts";

/** Swift's `named()`: `studio` read as `alpha`, `mini` as `Mini Dev`, and a third bot known only by its pairing string's label `zeta`. */
function named(): Env {
  let reading = withProfile(conversation(), STUDIO, { name: "alpha" });
  reading = withProfile(reading, MINI, { name: "Mini Dev" });
  return envOf(where(reading, CHANNEL_PLACE, withLabelled(devices(), 5, "zeta")));
}

/** Swift's `displayed()`: `studio` is `alpha` shown as `Study`, `mini` is `Mini Dev`. */
function displayed(studioShown = "Study", miniShown?: string): Env {
  let reading = withProfile(conversation(), STUDIO, { name: "alpha" });
  reading = withProfile(reading, MINI, { name: "Mini Dev" });
  reading = withNames(reading, [
    [STUDIO, studioShown],
    ...(miniShown ? [[MINI, miniShown] as const] : []),
  ]);
  return envOf(where(reading));
}

const ZETA = id(5);
const type = (state: Typing, env: Env, text: string) => edited(state, text, env);
/** Types `keys` one at a time after what the field holds, as the field hands each change over. */
const press = (state: Typing, env: Env, keys: string) =>
  [...keys].reduce((s, key) => edited(s, s.text + key, env), state);
const names = (state: Typing, env: Env) => matches(state, env).map((b) => b.name);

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
  const taken = listKey(s, env, { key: "Tab" });
  assert.equal(taken.taken, true, "Tab picks, as Return does");
  assert.equal(taken.state.label, ZETA);
  assert.equal(taken.state.text, "");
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

test("a typed name and a space become the label, and the rest stays the text", () => {
  const env = named();
  let s = type(START, env, "@mini dev fix the test");
  assert.equal(s.label, id(MINI), "the longest name wins");
  assert.equal(s.text, "fix the test", "the rest stays as the text");
  assert.equal(s.restored, true, "the rest is Markdown the person typed: the field reads it back");
  assert.equal(isPicking(s, env), false);
  s = type(s, env, "@alpha again");
  assert.equal(s.label, id(MINI), "one label per message: a second @name is text");
  assert.equal(s.text, "@alpha again");
  const d = type(START, env, "@ZETA\tgo");
  assert.equal(d.label, ZETA, "a label's name, any case, any whitespace after it");
  assert.equal(d.text, "go");
  const e = type(START, env, "@alphabet soup");
  assert.equal(e.label, undefined, "a name is whole: alphabet is not alpha");
  assert.equal(e.text, "@alphabet soup");
  const crlf = type(START, env, "@alpha\r\nnext");
  assert.equal(crlf.text, "next", "a CRLF is one whitespace, as Swift's one Character");
  assert.equal(crlf.label, id(STUDIO));
});

test("two bots of one name make no label", () => {
  const twins: BotChoice[] = [
    { id: id(MINI), name: "twin", isLabel: false, shown: "twin" },
    { id: id(STUDIO), name: "Twin", isLabel: false, shown: "Twin" },
  ];
  assert.equal(mention("@twin hi", twins), undefined);
  const one = [twins[0] as BotChoice];
  assert.deepEqual(mention("@twin hi", one), { bot: id(MINI), rest: "hi" });
  const plain = type(START, displayed("Twin", "twin"), "@twin hi");
  assert.equal(plain.label, undefined);
  assert.equal(plain.text, "@twin hi");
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
  const long = press(START, env, "@mini dev fix it");
  assert.equal(long.label, id(MINI), "the space after `mini` is still the start of a longer name");
  assert.equal(long.text, "fix it");
  const short = press(START, env, "@mini hello");
  assert.equal(short.label, id(STUDIO), "`mini` alone, once the next key leaves no longer name");
  assert.equal(short.text, "hello");
});

test("Escape keeps a typed name as text and the list closed until the @ goes", () => {
  const env = named();
  let s = type(START, env, "@al");
  s = closePicker(s);
  s = press(s, env, "pha is down again");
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
  assert.equal(isPicking(type(START, env, "a@b"), env), false, "not at the start");
  assert.equal(isPicking(type(START, env, "hi @"), env), false);
  assert.equal(isPicking(type(START, env, "@al\nx"), env), false, "no newline");
  assert.equal(isPicking(type(START, env, "@al\u2028x"), env), false, "a line separator is one");
  assert.equal(isPicking(type(START, env, "@qq"), env), false, "no bot matches");
  assert.equal(
    isPicking(type(START, env, "@mini d"), env),
    true,
    "a space while a bot word starts with it",
  );
  assert.equal(isPicking(type(START, env, "@mini x"), env), false, "a space once none does");
  const labelled = { ...type(START, env, "@alpha go"), text: "@a" };
  assert.equal(isPicking(labelled, env), false, "never with a label");
  const empty = envOf(
    where(conversation(), CHANNEL_PLACE, { ...devices(), rows: devices().rows.slice(0, 1) }),
  );
  assert.equal(isPicking(type(START, empty, "@"), empty), false, "no bot to list");
  assert.equal(
    isPicking(type(START, env, "@\u0301x"), env),
    false,
    "an @ with a mark on it is another character",
  );
});

test("a pick makes the label in front of the text and Backspace at the start removes it", () => {
  const reading = withProfile(conversation(), STUDIO, { name: "alpha" });
  const env = envOf(where(reading));
  let s = type(START, env, "@");
  s = move(s, env, 1);
  assert.equal(s.index, 1);
  s = listKey(s, env, { key: "Enter" }).state;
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
  // Shift with Up or Down extends the selection in the field, as Swift's selectors do.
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
  for (const key of ["Enter", "Tab", "Escape", "ArrowUp", "ArrowDown"] as const)
    assert.equal(listKey(closed, env, { key }).taken, false, key);
});

test("Return picks while the list is open, so nothing is sent; after a pick it sends", () => {
  const reading = withProfile(conversation(), STUDIO, { name: "alpha" });
  const where_ = where(reading);
  const env = envOf(where_);
  let s = press(START, env, "@al");
  assert.equal(s.text, "@al");
  assert.equal(isPicking(s, env), true);
  const open = context(CHANNEL_PLACE, { reading, busy: { picking: isPicking(s, env) } });
  assert.equal(canSend(open, draft(s.text)), false, "Return picks the highlighted bot there");
  s = listKey(s, env, { key: "Enter" }).state;
  s = type(s, env, "run it");
  const after = context(CHANNEL_PLACE, { reading, busy: { picking: isPicking(s, env) } });
  assert.equal(canSend(after, draft(s.text, { label: s.label })), true);
  const made = plan(after, draft(s.text, { label: s.label }));
  assert.equal(made.is === "send" && made.kind, 2, "the label is the bot, a prompt to it");
  assert.equal(made.is === "send" && made.message.is === "prompt" && made.message.bot, id(STUDIO));
});

test("the mention button starts the list as an @ does, and is off over text, in a thread, with a bot named and with no bot", () => {
  const env = envOf(where());
  assert.equal(canMention(START, env), true);
  const started = startMention(START, env);
  assert.equal(started?.text, "@");
  assert.equal(started && isPicking(started, env), true);
  const picked = started && pick(started, env, id(MINI));
  assert.equal(picked && canMention(picked, env), false, "a bot is already named");
  const thread = envOf(where(conversation(), threadPlace(MINE)));
  assert.equal(canMention(START, thread), false, "an @ in a thread is plain text");
  assert.equal(startMention(START, thread), undefined);
  assert.equal(canMention({ ...START, text: "hello" }, env), false);
  assert.equal(startMention({ ...START, text: "hello" }, env), undefined);
  const unread = envOf(where(conversation(), CHANNEL_PLACE, null));
  assert.equal(canMention(START, unread), false);
  const noBot = envOf(
    where(emptyReading(), CHANNEL_PLACE, { ...devices(), rows: devices().rows.slice(0, 1) }),
  );
  assert.equal(canMention(START, noBot), false);
  assert.equal(startMention(START, noBot), undefined);
});

test("markers of a typed mention are the last ones of the text", () => {
  const env = named();
  const text = "@alpha a\uFFFCb\uFFFC";
  const s = edited(START, text, env, ["one", "two"]);
  assert.equal(s.text, "a\uFFFCb\uFFFC");
  assert.deepEqual(s.markers, ["one", "two"]);
  const keepLast = edited(START, "@alpha \uFFFC x", env, ["only"]);
  assert.deepEqual(keepLast.markers, ["only"]);
  const none = edited(START, "@alpha go", env, ["stale"]);
  assert.deepEqual(none.markers, [], "no marker in the rest: none is kept");
  const plainText = edited(START, "a\uFFFCb", env);
  assert.deepEqual(plainText.markers, [undefined], "no marker given: each U+FFFC is an orphan");
});
