/**
 * The composer's field in a real window under the app's content policy (plan 12.6, U5c): its keys by real key events, its input
 * method by the DevTools protocol (as probe C's c2), its paste, cut, copy and drop by events built over a `DataTransfer` of their
 * own (no test touches the system's clipboard), the label and the chips, the empty field's words, the length of a keystroke on a long
 * text, and a seeded fuzz of operations, undo and redo against the DOM and the selection (probe C's c3). The pure decisions are
 * `editor.test.ts`'s. Nothing here waits for a time: each wait is on a condition.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { literal, openPage, type Page } from "../../window/page-driver.ts";
import { testPages } from "../../window/pages.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.load("composer-field.html", {});
  await page.until("document.documentElement.dataset.ready === 'true'");
});
after(() => page.close());

type Config = Record<string, unknown>;
interface Seen {
  keys: { key: string; shift: boolean; meta: boolean; repeat: boolean; empty: boolean }[];
  changes: { text: string; label?: string; markers: (string | undefined)[]; empty: boolean }[];
  files: string[];
  moves: number;
  composing: boolean[];
  sends: number;
  refused: string[];
}

const mount = (config: Config = {}) => page.eval(`cf.mount(${literal(config)}); true`);
const text = () => page.eval<string>("cf.field().draft().text");
const seen = () => page.eval<Seen>("cf.seen()");
const lines = () => page.eval<{ tag: string; text: string }[]>("cf.lines()");
const send = (type: string, init: object = {}) =>
  page.eval<{ prevented: boolean; copied: string }>(
    `cf.sendEvent(${literal(type)}, ${literal(init)})`,
  );
/** Return as the system makes it: the key, the character and the release. */
const ret = (modifiers: string[] = []) =>
  page.keys([
    { type: "keyDown", keyCode: "Enter", modifiers },
    { type: "char", keyCode: "Enter", modifiers },
    { type: "keyUp", keyCode: "Enter", modifiers },
  ]);
const ime = (data: string) =>
  page.cdp("Input.imeSetComposition", {
    text: data,
    selectionStart: data.length,
    selectionEnd: data.length,
  });
const commit = (data: string) => page.cdp("Input.insertText", { text: data });
/** The field's one line element, which a composition must leave as it was. */
const keepLine = () =>
  page.eval("globalThis.kept = document.querySelector('.pd-field').firstElementChild; true");
const sameLine = () =>
  page.eval<boolean>("globalThis.kept === document.querySelector('.pd-field').firstElementChild");

test("typing, Backspace, arrows and undo by real keys: each edit is the model's, and Command-Z gives the text before it", async () => {
  await mount();
  await page.type("hello");
  assert.equal(await text(), "hello");
  await page.press("Backspace");
  assert.equal(await text(), "hell");
  await page.press("z", ["meta"]);
  assert.equal(await text(), "hello");
  await page.press("z", ["meta"]);
  assert.equal(await text(), "");
  await page.press("z", ["meta", "shift"]);
  assert.equal(await text(), "hello");
  assert.deepEqual(await lines(), [{ tag: "div", text: "hello" }]);
});

test("a move of the caret by an arrow reaches the model, so that the next letter lands there", async () => {
  await mount();
  await page.type("ab");
  await page.press("Left");
  await page.until("cf.seen().moves > 0");
  await page.type("X");
  assert.equal(await text(), "aXb");
});

test("Return is a new line of the model, Shift-Return too, and a bullet's empty item ends the list", async () => {
  await mount();
  await page.type("a");
  await ret();
  await page.type("b");
  assert.equal(await text(), "a\nb");
  await ret(["shift"]);
  assert.equal((await lines()).length, 3);
  await mount();
  // A bullet comes from a restored draft or the tool, never from "- " typed (the field does not read what is typed as Markdown).
  await page.eval("cf.field().setDraft({ text: '- x', markers: [] }); cf.field().focus(); true");
  await ret();
  assert.deepEqual(
    (await lines()).map((l) => l.tag),
    ["li", "li"],
  );
  await ret();
  assert.deepEqual(
    (await lines()).map((l) => l.tag),
    ["li", "div"],
  );
});

test("with Return sending, the card takes Return and nothing is added, and a held Return reaches it as a repeat", async () => {
  await mount({ enterSends: true });
  await page.type("a");
  await ret();
  assert.equal((await seen()).sends, 1);
  assert.equal(await text(), "a");
  await page.keys([
    { type: "keyDown", keyCode: "Enter", modifiers: ["isAutoRepeat"] },
    { type: "keyUp", keyCode: "Enter" },
  ]);
  const { keys } = await seen();
  assert.equal(keys.at(-1)?.repeat, true);
  // Shift-Return is the card's to refuse: it is a new line.
  await ret(["shift"]);
  assert.equal((await lines()).length, 2);
});

test("Command-Return is never a new line, and is the card's to answer", async () => {
  await mount();
  await page.type("a");
  await page.keys([
    { type: "keyDown", keyCode: "Enter", modifiers: ["meta"] },
    { type: "keyUp", keyCode: "Enter", modifiers: ["meta"] },
  ]);
  assert.equal(await text(), "a");
  assert.equal((await seen()).keys.at(-1)?.meta, true);
});

test("an open bot list takes Up, Down, Tab and Escape before the field does", async () => {
  await mount({ picking: true });
  await page.type("@m");
  await forgetKeys();
  for (const key of ["Up", "Down", "Tab", "Escape"]) await page.press(key);
  const { keys } = await seen();
  assert.deepEqual(
    keys.map((k) => k.key),
    ["ArrowUp", "ArrowDown", "Tab", "Escape"],
  );
  assert.equal(await text(), "@m");
});
const forgetKeys = () => page.eval("cf.forget(); true");

test("Backspace with the caret at the start takes the label off and leaves the text; the next one does nothing", async () => {
  await mount({ label: true });
  await page.type("ab");
  await page.press("Left");
  await page.press("Left");
  await page.press("Backspace");
  assert.equal(await page.eval("document.querySelector('.pd-label').hidden"), true);
  assert.equal(await text(), "ab");
  await page.press("Backspace");
  assert.equal(await text(), "ab");
});

test("the label is no text of the field, and the first line starts after it", async () => {
  await mount({ label: true });
  await page.type("hi");
  const draft = await page.eval<{ text: string; label: string }>("cf.field().draft()");
  assert.deepEqual({ text: draft.text, label: draft.label }, { text: "hi", label: "bot-1" });
  const gap = await page.eval<number>(
    `(() => { const r = document.createRange(); const t = document.querySelector('.pd-field').firstChild.firstChild;
      r.setStart(t, 0); r.setEnd(t, 2);
      return r.getBoundingClientRect().left - document.querySelector('.pd-label').getBoundingClientRect().right; })()`,
  );
  assert.ok(gap >= -0.5, `the text starts ${gap} pixels after the label`);
});

for (const theme of ["light", "dark"]) {
  test(`${theme}: the label is drawn as a message's mention is, on the mention tokens`, async () => {
    await mount({ label: true });
    const seen = await page.eval<[string, string, string, string]>(`(() => {
      document.documentElement.dataset.theme = ${literal(theme)};
      const probe = document.createElement("i");
      probe.style.background = "var(--color-mention-bg)";
      probe.style.color = "var(--color-mention-text)";
      document.body.append(probe);
      const [want, got] = [probe, document.querySelector(".pd-label")].map((e) => getComputedStyle(e));
      const out = [got.backgroundColor, want.backgroundColor, got.color, want.color];
      probe.remove();
      delete document.documentElement.dataset.theme;
      return out;
    })()`);
    assert.notEqual(seen[1], "rgba(0, 0, 0, 0)", "the tokens are loaded");
    assert.deepEqual([seen[0], seen[2]], [seen[1], seen[3]]);
  });
}

test("Command-B at a caret tells the card the tools changed, and Command-Shift-B does nothing", async () => {
  await mount();
  await page.type("ab");
  await page.eval("cf.forget(); true");
  await page.press("b", ["meta"]);
  assert.equal((await seen()).moves, 1);
  assert.deepEqual(await page.eval("cf.field().state().active"), ["strong", "block:p"]);
  await page.press("b", ["meta", "shift"]);
  assert.equal((await seen()).moves, 1);
  assert.deepEqual(await page.eval("cf.field().state().active"), ["strong", "block:p"]);
});

test("an edit tells the card whether the field is blank, and what it reads is the draft", async () => {
  await mount();
  await page.type("a");
  assert.equal((await seen()).changes.at(-1)?.empty, false);
  await page.press("Backspace");
  assert.equal((await seen()).changes.at(-1)?.empty, true);
});

test("Command-B on a selection makes it bold in the Markdown", async () => {
  await mount();
  await page.type("hello");
  await page.selectAll();
  await page.press("b", ["meta"]);
  assert.equal(await text(), "**hello**");
});

test("a paste is cancelled and its text goes in through the model: HTML makes no element and a text/html alone inserts nothing", async () => {
  await mount();
  const html =
    '<b>bold</b><i>it</i><a href="https://e.co">l</a><img src="data:image/png;base64,AAAA">';
  const out = await send("paste", { types: { "text/plain": "x y", "text/html": html } });
  assert.equal(out.prevented, true);
  assert.equal(await text(), "x y");
  assert.equal(
    await page.eval(
      "document.querySelectorAll('.pd-field b, .pd-field i, .pd-field a, .pd-field img').length",
    ),
    0,
  );
  await send("paste", { types: { "text/html": html } });
  assert.equal(await text(), "x y");
  await send("paste", { types: { "text/plain": "a￼b" } });
  assert.equal(await text(), "x yab");
  await page.press("z", ["meta"]);
  assert.equal(await text(), "x y");
});

test("a paste and a drop write the hidden code points of their text as numbers in the field, which is what the draft holds", async () => {
  await mount();
  await send("paste", { types: { "text/plain": "a\u{E0041}b\u200Bc" } });
  assert.equal(await text(), "a[U+E0041]b[U+200B]c");
  assert.equal((await seen()).changes.at(-1)?.text, "a[U+E0041]b[U+200B]c");
  await mount();
  await send("drop", { types: { "text/plain": "d\u202Ee" } });
  assert.equal(await text(), "d[U+202E]e");
  // An emoji's joiner is no hiding.
  await send("paste", { types: { "text/plain": "\u{1F468}\u200D\u{1F469}" } });
  assert.match(await text(), /\u{1F468}\u200D\u{1F469}$/u);
});

test("a pasted file goes to the card and never into the field; a picture with text beside it is the text", async () => {
  await mount();
  await send("paste", { files: ["a.pdf"], types: { "text/plain": "a.pdf" } });
  await send("paste", { files: ["shot.png"] });
  await send("paste", { files: ["cell.png"], types: { "text/plain": "a cell" } });
  assert.deepEqual((await seen()).files, ["a.pdf", "shot.png"]);
  assert.equal(await text(), "a cell");
  assert.equal(
    await page.eval("document.querySelectorAll('.pd-field img, .pd-field [data-atom]').length"),
    0,
  );
});

test("a picture copied in Finder comes with its name as text: it is attached, and the name is not pasted, by a paste and by a drop", async () => {
  await mount();
  await send("paste", { files: ["shot.png"], types: { "text/plain": "shot.png" } });
  await send("drop", { files: ["other.png"], types: { "text/plain": "other.png" } });
  await send("paste", { files: ["a.png", "b.pdf"], types: { "text/plain": "b.pdf\na.png" } });
  assert.deepEqual((await seen()).files, ["shot.png", "other.png", "a.png", "b.pdf"]);
  assert.equal(await text(), "");
});

/**
 * A drag from outside as Chromium builds it (`Input.dispatchDragEvent`): a script-made `DataTransfer` has `effectAllowed` "none" and
 * cannot be set, so the source's allowed effects come as the drag's operation mask (copy 1, move 16, every one 0xffff, none 0).
 */
interface Drag {
  type: string;
  prevented: boolean;
  effectAllowed: string;
  dropEffect: string;
}
const dragOver = async (mask: number, at?: { x: number; y: number }) => {
  const point =
    at ??
    (await page.eval<{ x: number; y: number }>(
      "(() => { const r = document.querySelector('.pd-field').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + 8) }; })()",
    ));
  const data = { items: [{ mimeType: "text/plain", data: "X" }], dragOperationsMask: mask };
  await page.eval("cf.forget(); true");
  for (const type of ["dragEnter", "dragOver"])
    await page.cdp("Input.dispatchDragEvent", { type, ...point, data });
  const heard = await page.eval<Drag[]>("cf.drags()");
  await page.cdp("Input.dispatchDragEvent", { type: "dragCancel", ...point, data });
  return heard.filter((d) => d.type === "dragover").at(-1);
};

test("a drag over the field is taken only where it can land: not when the composer is not ready, nor over a composition, nor with an effect the source forbids", async () => {
  await mount();
  assert.deepEqual(await dragOver(0xffff), {
    type: "dragover",
    prevented: true,
    effectAllowed: "all",
    dropEffect: "copy",
  });
  assert.deepEqual(await dragOver(1), {
    type: "dragover",
    prevented: true,
    effectAllowed: "copy",
    dropEffect: "copy",
  });
  assert.deepEqual(await dragOver(16), {
    type: "dragover",
    prevented: true,
    effectAllowed: "move",
    dropEffect: "move",
  });
  assert.equal((await dragOver(0))?.prevented, false);
  await page.eval("cf.setEditable(false); true");
  assert.equal((await dragOver(0xffff))?.prevented, false);
  await page.eval("cf.setEditable(true); cf.field().focus(); true");
  await ime("に");
  assert.equal((await dragOver(0xffff))?.prevented, false);
  await commit("日");
});

test("a drag that began in the field is ignored when it drops, and a drag from outside after it is taken (no flag outlives a drag with no dragend)", async () => {
  await mount();
  await page.type("ab");
  // The drag's own data carries the field's type once `dragstart` ran: a drop with that type is the engine's own move.
  const own = await page.eval<string>(
    `(() => { const field = document.querySelector('.pd-field'); const data = new DataTransfer();
      field.dispatchEvent(new DragEvent('dragstart', { dataTransfer: data, bubbles: true, cancelable: true }));
      const types = [...data.types].join(',');
      data.setData('text/plain', 'X');
      field.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
      return types; })()`,
  );
  assert.match(own, /application\/x-pardner-field-/);
  assert.equal(await text(), "ab");
  // The drop from outside is a real one, at the end of the text, where the engine would put the caret.
  const point = await page.eval<{ x: number; y: number }>("cf.endPoint()");
  const data = { items: [{ mimeType: "text/plain", data: "X" }], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"])
    await page.cdp("Input.dispatchDragEvent", { type, ...point, data });
  assert.equal(await text(), "abX");
});

test("a composer that stops taking edits during a composition ends it: the card is told, the text is the model's, and typing works after", async () => {
  await mount();
  await page.type("ab");
  await ime("に");
  assert.deepEqual((await seen()).composing, [true]);
  await page.eval("cf.setEditable(false); true");
  assert.deepEqual((await seen()).composing, [true, false]);
  assert.equal(await text(), "ab");
  assert.deepEqual(await lines(), [{ tag: "div", text: "ab" }]);
  await page.eval("cf.setEditable(true); cf.field().focus(); true");
  await page.type("c");
  assert.equal(await text(), "abc");
});

test("a composer that stops taking edits during a composition over a selected word leaves the word", async () => {
  await mount();
  await page.type("hello");
  await page.selectAll();
  await ime("に");
  await page.eval("cf.setEditable(false); true");
  assert.deepEqual((await seen()).composing, [true, false]);
  assert.equal(await text(), "hello");
  assert.deepEqual(await lines(), [{ tag: "div", text: "hello" }]);
  await page.eval("cf.setEditable(true); cf.field().focus(); true");
  await page.press("z", ["meta"]);
  assert.equal(await text(), "");
});

test("a chip with no marker is numbered as Swift numbers it, and copy and cut write what its copy writes, an empty text included", async () => {
  await mount();
  await page.eval(
    "cf.field().setDraft({ text: '\\uFFFC\\uFFFC\\uFFFC', markers: [undefined, 'p1', 'p2'] }); true",
  );
  assert.deepEqual(
    await page.eval("[...document.querySelectorAll('.pd-chip')].map((c) => c.textContent)"),
    ["Image 1", "Image 1", "Image 2"],
  );
  // The second chip is the draft's first marker: it shows Image 1 and copies [Image 1]; the third is the second marker.
  await page.eval("cf.placeSelection(0, 1, 0, 2); true");
  assert.equal((await send("copy")).copied, "[Image 1]");
  await page.eval("cf.placeSelection(0, 2, 0, 3); true");
  assert.equal((await send("copy")).copied, "[Image 2]");
  await page.eval("cf.placeSelection(0, 0, 0, 1); true");
  assert.equal((await send("copy")).copied, "");
  assert.equal((await send("cut")).copied, "");
  assert.equal(await page.eval("document.querySelectorAll('.pd-chip').length"), 2);
});

test("a format command of the menu tells the card, as the key does", async () => {
  await mount();
  await page.type("ab");
  const moves = (await seen()).moves;
  assert.equal((await send("beforeinput", { inputType: "formatBold" })).prevented, true);
  assert.equal((await seen()).moves, moves + 1);
});

test("a suggestion wider than the room beside the bot's label wraps there, within the field, and does not drop below the label", async () => {
  await mount({
    label: true,
    placeholder: "Message #general",
    suggestion: "a long guess of the bot ".repeat(8),
  });
  // A pseudo-element's box cannot be measured against the label's from script: its computed rule is what the layout follows.
  assert.equal(
    await page.eval("getComputedStyle(document.querySelector('.pd-field'), '::before').float"),
    "none",
  );
});

test("a suggestion, short or long, leaves the field's first line where it is: the caret does not move up out of the field", async () => {
  const gap = () =>
    page.eval<number>(
      `(() => { const f = document.querySelector(".pd-field"); return f.firstElementChild.getBoundingClientRect().top - f.getBoundingClientRect().top; })()`,
    );
  await mount({ placeholder: "Message #general" });
  const rest = await gap();
  for (const suggestion of ["run the tests", "a long guess of the bot ".repeat(30)]) {
    await mount({ placeholder: "Message #general", suggestion });
    // A tolerance of two pixels: the property is "not twenty pixels up", not an exact offset.
    assert.ok(
      Math.abs((await gap()) - rest) <= 2,
      `the first line moved with a ${suggestion.length} character suggestion`,
    );
  }
});

test("a picture that arrives during a composition goes in when it ends", async () => {
  await mount();
  await page.type("ab");
  await ime("に");
  await page.eval("cf.field().insertAtom('p1'); true");
  assert.equal(await page.eval("cf.field().draft().markers.length"), 0);
  await commit("日");
  await page.until("cf.seen().composing.length === 2");
  assert.deepEqual(await page.eval("cf.field().draft().markers"), ["p1"]);
});

test("a composer that is not ready takes no edit: the field is not editable, and a paste, a cut or a drop of text or of a file does nothing", async () => {
  await mount({ editable: false });
  assert.equal(await page.eval("document.querySelector('.pd-field').isContentEditable"), false);
  await send("paste", { types: { "text/plain": "x" } });
  await send("paste", { files: ["a.pdf"] });
  await send("drop", { types: { "text/plain": "y" } });
  await send("drop", { files: ["b.pdf"] });
  await send("cut");
  assert.equal(await text(), "");
  assert.deepEqual((await seen()).files, []);
});

test("a text over the mark limit is refused whole and the field is left as it was", async () => {
  await mount({ refuseOver: 5 });
  await send("paste", { types: { "text/plain": "short" } });
  await send("paste", { types: { "text/plain": "far too long" } });
  assert.equal(await text(), "short");
  assert.equal((await seen()).refused.length, 1);
});

test("copy writes the selection with a chip as [Image N] and changes nothing; cut writes it and takes it out, an undo brings it back", async () => {
  await mount();
  await page.type("ab");
  await page.eval("cf.field().insertAtom('p1'); true");
  await page.type("cd");
  await page.selectAll();
  assert.equal((await send("copy")).copied, "ab[Image 1]cd");
  assert.equal(await text(), "ab￼cd");
  const cut = await send("cut");
  assert.equal(cut.copied, "ab[Image 1]cd");
  assert.equal(await text(), "");
  await page.press("z", ["meta"]);
  assert.equal(await text(), "ab￼cd");
});

test("a chip is one character: Backspace after it takes it whole and an undo brings it back with its marker", async () => {
  await mount();
  await page.type("a");
  await page.eval("cf.field().insertAtom('p1'); true");
  assert.deepEqual((await page.eval<{ markers: string[] }>("cf.field().draft()")).markers, ["p1"]);
  await page.press("Backspace");
  assert.deepEqual((await page.eval<{ markers: string[] }>("cf.field().draft()")).markers, []);
  await page.press("z", ["meta"]);
  assert.deepEqual((await page.eval<{ markers: string[] }>("cf.field().draft()")).markers, ["p1"]);
});

test("a drop of text lands at the point, a point on a chip at its near edge, and a dropped file goes to the card", async () => {
  await mount();
  await page.type("ab");
  await page.eval("cf.field().insertAtom('p1'); true");
  await page.type("cd");
  const chip = await page.eval<{ x: number; y: number; left: number; width: number }>(
    "cf.chipCentre(0)",
  );
  await send("drop", { types: { "text/plain": "L" }, x: chip.left + 1, y: chip.y });
  assert.equal(await text(), "abL￼cd");
  const moved = await page.eval<{ x: number; y: number; left: number; width: number }>(
    "cf.chipCentre(0)",
  );
  await send("drop", { types: { "text/plain": "R" }, x: moved.left + moved.width - 1, y: moved.y });
  assert.equal(await text(), "abL￼Rcd");
  await send("drop", { files: ["x.pdf"], x: moved.left, y: moved.y });
  assert.deepEqual((await seen()).files, ["x.pdf"]);
  assert.equal(await text(), "abL￼Rcd");
});

test("an input method: its commit is one model edit and one undo step, and the field is not drawn again while it composes", async () => {
  await mount();
  await page.type("ab");
  await page.press("Left");
  await page.until("cf.seen().moves > 0");
  await keepLine();
  await ime("に");
  await ime("にほ");
  await ime("にほん");
  assert.equal(await sameLine(), true);
  assert.deepEqual((await seen()).composing, [true]);
  await commit("日本");
  await page.until("cf.seen().composing.length === 2");
  assert.equal(await text(), "a日本b");
  assert.deepEqual(await lines(), [{ tag: "div", text: "a日本b" }]);
  await page.press("z", ["meta"]);
  assert.equal(await text(), "ab");
});

test("an input method over a selection replaces it; one cancelled with no text changes nothing; two in a row are two steps", async () => {
  await mount();
  await page.type("abc");
  await page.eval("(() => { cf.placeSelection(0, 0, 0, 2); })()");
  await page.until("cf.seen().moves > 0");
  await ime("日");
  await commit("日");
  await page.until("cf.seen().composing.length === 2");
  assert.equal(await text(), "日c");
  await forgetKeys();
  await ime("か");
  await ime("");
  assert.equal(await text(), "日c");
  await ime("下");
  await commit("下");
  await page.until("cf.seen().composing.length >= 2");
  await page.press("z", ["meta"]);
  assert.equal(await text(), "日c");
});

test("Return while an input method composes sends nothing and adds no line", async () => {
  await mount({ enterSends: true });
  await page.type("ab");
  await ime("に");
  await page.cdp("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    windowsVirtualKeyCode: 229,
    key: "Process",
    code: "Enter",
  });
  await page.cdp("Input.dispatchKeyEvent", {
    type: "keyDown",
    windowsVirtualKeyCode: 13,
    key: "Enter",
    code: "Enter",
    text: "\r",
  });
  await page.cdp("Input.dispatchKeyEvent", {
    type: "keyUp",
    windowsVirtualKeyCode: 13,
    key: "Enter",
    code: "Enter",
  });
  assert.equal((await seen()).sends, 0);
  await commit("日");
  await page.until("cf.seen().composing.length === 2");
  assert.equal((await lines()).length, 1);
  assert.equal(await text(), "ab日");
});

test("a draft is given as the card holds it: restored reads Markdown, typed does not, and the same draft again changes nothing", async () => {
  await mount();
  await page.eval("cf.field().setDraft({ text: '**b** x', markers: [] }); true");
  assert.equal(await page.eval("document.querySelectorAll('.pd-field strong').length"), 1);
  await page.eval("cf.field().setDraft({ text: '**b** x', markers: [] }, true); true");
  // The same text is the draft already held: it is not read again, so the marks stay.
  assert.equal(await page.eval("document.querySelectorAll('.pd-field strong').length"), 1);
  await page.eval("cf.field().setDraft({ text: '**b**!', markers: [] }, true); true");
  assert.equal(await page.eval("document.querySelectorAll('.pd-field strong').length"), 0);
  assert.equal(await text(), "**b**!");
  await page.eval("cf.field().setDraft({ text: 'a\\uFFFCb\\uFFFC', markers: ['p1'] }); true");
  assert.deepEqual((await page.eval<{ markers: unknown[] }>("cf.field().draft()")).markers, [
    "p1",
    undefined,
  ]);
  assert.equal((await page.eval<{ canUndo: boolean }>("cf.field().state()")).canUndo, false);
});

test("an empty field says its words by a class and an attribute, never as text, and the bot's guess takes their place", async () => {
  await mount({ placeholder: "Message #general", suggestion: "run the tests" });
  assert.equal(
    await page.eval("document.querySelector('.pd-field').classList.contains('blank')"),
    true,
  );
  assert.equal(await page.eval("document.querySelector('.pd-field').textContent"), "");
  assert.match(
    await page.eval<string>(
      "getComputedStyle(document.querySelector('.pd-field'), '::before').content",
    ),
    /run the tests/,
  );
  assert.equal(await text(), "");
  await page.type("a");
  assert.equal(
    await page.eval("document.querySelector('.pd-field').classList.contains('blank')"),
    false,
  );
  await mount({ placeholder: "Message #general" });
  assert.match(
    await page.eval<string>(
      "getComputedStyle(document.querySelector('.pd-field'), '::before').content",
    ),
    /Message #general/,
  );
});

test("a chip says its number in the text and shows its picture when the card has it; the label follows a picture on the first line down", async () => {
  await mount({ label: true, pictures: { p2: "app://main/thumb.png" } });
  await page.eval("cf.field().insertAtom('p1'); cf.field().insertAtom('p2'); true");
  assert.equal(await page.eval("document.querySelector('.pd-chip').textContent"), "Image 1");
  assert.equal(
    await page.eval("document.querySelectorAll('.pd-chip')[1].firstElementChild.alt"),
    "Image 2",
  );
  assert.equal(
    await page.eval("document.querySelector('.pd-label').classList.contains('tall')"),
    true,
  );
  await page.eval("cf.field().removeAtom('p1'); true");
  assert.equal(
    await page.eval("document.querySelector('.pd-chip').firstElementChild.alt"),
    "Image 1",
  );
  await page.eval("cf.field().setDraft({ text: 'plain', markers: [] }); true");
  assert.equal(
    await page.eval("document.querySelector('.pd-label').classList.contains('tall')"),
    false,
  );
});

test("destroying the field takes away its elements and every listener", async () => {
  await mount();
  assert.ok((await page.eval<{ listeners: number }>("cf.host()")).listeners > 0);
  await page.eval("cf.field().destroy(); true");
  const after = await page.eval<{ children: string[]; listeners: number }>("cf.host()");
  assert.deepEqual(after, { children: [], listeners: 0 });
});

test("a keystroke on 500 lines is the handler of one line, within a bound that a slow runner keeps", async () => {
  await mount();
  await page.eval("cf.fill(500); cf.field().focus(); true");
  const { median } = await page.eval<{ median: number; max: number }>("cf.timeKeys(30)");
  // Probe C measured 1 to 1.7 ms on the dev Mac: the bound is for the hosted runner.
  assert.ok(median < 30, `a keystroke took ${median} ms`);
});

test("a seeded fuzz of operations, undo and redo: the DOM is the render of the model and the selection is the model's after every step", async () => {
  const out = await page.eval<{
    runs: number;
    steps: number;
    violations: string[];
    undoChecks: number;
    undoFailed: number;
  }>("cf.fuzz(20261209, 60, 12)");
  assert.deepEqual(out.violations, []);
  assert.equal(out.runs, 60);
  assert.equal(out.steps, 720);
  assert.equal(out.undoFailed, 0);
});
