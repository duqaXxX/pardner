/**
 * The review round of U5c: what a copied file's name is, what a copy writes for a chip with no marker, how a long paste and each edit
 * cost, what the card is told of an edit, a chip that arrives during a composition, the tools' commit through the editor, and the
 * format shortcuts (Swift refuses Command-Shift-B and Command-Shift-I). The page's events are the window tests'; these are the
 * decisions under them, run in Node.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  type Change,
  chipRanks,
  dropEffect,
  Editor,
  type Hooks,
  type KeyInfo,
  markersOf,
  pasted,
  selectedText,
  shortcutOf,
} from "../../../../desktop/pages/composer/field/editor.ts";
import * as M from "../../../../desktop/pages/composer/field/model.ts";
import { pos, sel } from "../../../../desktop/pages/composer/field/model.ts";
import * as ops from "../../../../desktop/pages/composer/field/ops.ts";
import { plain, restored } from "../../../../desktop/pages/composer/field/parse.ts";
import { applyTool, type ToolId } from "../../../../desktop/pages/composer/field/tools.ts";
import { md, state } from "./rig.ts";

const log = (n: number) =>
  Array.from({ length: n }, (_, i) => `line ${i} of a pasted log with some words`).join("\n");

function rig() {
  const seen = {
    draws: 0,
    changes: [] as Change[],
    composing: [] as boolean[],
  };
  const hooks: Hooks = {
    draw: () => void seen.draws++,
    changed: (change) => void seen.changes.push(change),
    invalidate() {},
    composing: (on) => void seen.composing.push(on),
  };
  return { editor: new Editor(hooks), seen };
}

// ---- row 1: a file copied in Finder comes with its name as text

test("a text that is exactly the files' names is no text: a picture copied in Finder is attached, not pasted as its name", () => {
  const png = { type: "image/png", name: "Screenshot 2026-12-09 at 10.00.00.png" };
  assert.deepEqual(pasted([png], "Screenshot 2026-12-09 at 10.00.00.png"), { is: "files" });
  const pdf = { type: "application/pdf", name: "report.pdf" };
  assert.deepEqual(pasted([pdf], "report.pdf"), { is: "files" });
});

test("several files' names, in any order, one a line with any line end and a last one empty, are no text", () => {
  const a = { type: "image/png", name: "a.png" };
  const b = { type: "image/jpeg", name: "b.jpg" };
  assert.deepEqual(pasted([a, b], "a.png\nb.jpg"), { is: "files" });
  assert.deepEqual(pasted([a, b], "b.jpg\r\na.png\r\n"), { is: "files" });
  assert.deepEqual(pasted([a, b], "b.jpg\ra.png"), { is: "files" });
});

test("a picture with a text that is more than its name keeps the text; a name alone of another picture is a text", () => {
  const png = { type: "image/png", name: "a.png" };
  assert.deepEqual(pasted([png], "a.png and more"), { is: "text", text: "a.png and more" });
  assert.deepEqual(pasted([png], "a.png\nb.png"), { is: "text", text: "a.png\nb.png" });
  assert.deepEqual(pasted([png], "b.png"), { is: "text", text: "b.png" });
  assert.deepEqual(pasted([png, png], "a.png"), { is: "text", text: "a.png" });
  assert.deepEqual(pasted([png], "a cell"), { is: "text", text: "a cell" });
});

test("a file with no name beside a blank text is a file, and a name that is no more than blanks never matches a blank text", () => {
  assert.deepEqual(pasted([{ type: "image/png" }], ""), { is: "files" });
  assert.deepEqual(pasted([{ type: "image/png", name: "" }], "  "), { is: "text", text: "  " });
});

// ---- row 6: a chip with no marker is nothing in a copy and in its numbering

test("a copy writes nothing for a chip with no marker and counts markers only (F4)", () => {
  const d = plain("x￼y", []);
  assert.equal(selectedText(d, M.sel(M.pos(0, 0), M.pos(0, 3))), "xy");
  const mixed = restored("a￼b￼c", [undefined as unknown as string, "m2"]);
  assert.deepEqual(markersOf(mixed), [undefined, "m2"]);
  assert.equal(selectedText(mixed, M.sel(M.pos(0, 0), M.pos(0, 5))), "ab[Image 1]c");
});

// ---- fix round 2

test("a chip's number on the screen is the count of markers up to it, a chip with no marker taking the one before it and at least 1 (Swift's rank)", () => {
  assert.deepEqual(chipRanks(["bare-1", "m1", "m2"]), [1, 1, 2]);
  assert.deepEqual(chipRanks(["m1", "bare-2", "m2"]), [1, 1, 2]);
  assert.deepEqual(chipRanks(["bare-1", "bare-2"]), [1, 1]);
  assert.deepEqual(chipRanks([]), []);
});

test("the number a chip shows is the one a copy of it writes (a bare chip first)", () => {
  const d = restored("￼￼￼", [undefined as unknown as string, "m1", "m2"]);
  const ids = d.blocks[0]?.runs.flatMap((r) => (r.atom === undefined ? [] : [r.atom])) ?? [];
  const ranks = chipRanks(ids);
  // The second chip of the draft is the first marker: the field shows Image 1 and copies [Image 1].
  assert.equal(selectedText(d, M.sel(M.pos(0, 1), M.pos(0, 2))), "[Image 1]");
  assert.equal(ranks[1], 1);
  assert.equal(selectedText(d, M.sel(M.pos(0, 2), M.pos(0, 3))), "[Image 2]");
  assert.equal(ranks[2], 2);
});

test("a cut of a selection of chips with no marker gives an empty text and takes them out; a cut of nothing gives none", () => {
  const { editor } = rig();
  editor.load(restored("a￼b", [undefined as unknown as string]));
  editor.sync(sel(pos(0, 1), pos(0, 2)));
  assert.equal(editor.cut(), "");
  assert.equal(md(editor.state), "ab");
  editor.sync(sel(pos(0, 1)));
  assert.equal(editor.cut(), null);
  editor.compositionStart();
  assert.equal(editor.cut(), null);
});

// ---- row 4: a long paste is linear

test("one paste of 20,000 lines (850 KB) stays under 1.5 s, and its lines are the text (F2)", () => {
  const { editor } = rig();
  const text = log(20000);
  const t = performance.now();
  editor.paste(text);
  const ms = performance.now() - t;
  // The quadratic version took 7.3 s here; a loaded CI runner gets a wide margin on the linear one.
  assert.ok(ms < 1500, `paste of 20,000 lines took ${ms.toFixed(0)} ms`);
  assert.equal(editor.state.doc.blocks.length, 20000);
  assert.equal(
    M.textOf(editor.state.doc.blocks[19999] as M.Block),
    "line 19999 of a pasted log with some words",
  );
  assert.equal(editor.state.sel.f.b, 19999);
});

test("a multi-line text goes into the middle of a styled line, a heading and over a selection as the sequence of its pieces", () => {
  const into = (md0: string, at: number, text: string, to = at) => {
    const st = state(restored(md0));
    const p = (o: number) => M.pos(0, o);
    return ops.insertText({ ...st, sel: sel(p(at), p(to)) }, text);
  };
  const lines = (st: M.FieldState) =>
    st.doc.blocks.map(
      (b) => `${b.type}:${M.textOf(b)}:${b.runs.map((r) => (r.marks.strong ? "B" : "-")).join("")}`,
    );
  assert.deepEqual(lines(into("ab", 1, "X\nY\nZ")), ["p:aX:-", "p:Y:-", "p:Zb:-"]);
  assert.deepEqual(lines(into("# head", 2, "1\n2")), ["h1:he1:-", "h1:2ad:-"]);
  assert.deepEqual(lines(into("abcd", 1, "\n", 3)), ["p:a:-", "p:d:-"]);
  assert.deepEqual(lines(into("ab", 1, "X\n")), ["p:aX:-", "p:b:-"]);
  assert.deepEqual(lines(into("ab", 1, "\n\nX")), ["p:a:-", "p::", "p:Xb:-"]);
  // The marks of the line at the caret go on the text, the tail keeps its own.
  assert.deepEqual(lines(into("**ab**", 1, "X\nY")), ["p:aX:B", "p:Yb:B"]);
  const out = into("ab", 1, "X\nY");
  assert.deepEqual(out.sel.f, pos(1, 1));
  assert.equal(out.doc.blocks.length, 2);
  // A caret that did not move for the text: an empty insert over a selection is a delete.
  assert.deepEqual(lines(into("abc", 1, "", 2)), ["p:ac:-"]);
});

// ---- row 5: the card is told in a thunk, serialized once, at the cost of the emptiness check

test("an edit tells the card a thunk and the field's emptiness, and serializes nothing until the thunk is read (F3)", () => {
  const { editor, seen } = rig();
  editor.paste(log(8000));
  seen.changes.length = 0;
  const t = performance.now();
  for (let i = 0; i < 20; i++) editor.input("insertText", "x");
  const per = (performance.now() - t) / 20;
  assert.equal(seen.changes.length, 20);
  assert.equal(seen.changes[0]?.empty, false);
  // The draft of 335 KB took 30 ms an edit; the edit with no read costs what the model's edit costs.
  assert.ok(per < 15, `an edit on 335 KB took ${per.toFixed(1)} ms with no read`);
});

test("the thunk gives the draft of the model now, one object for one document however often it is read", () => {
  const { editor, seen } = rig();
  type(editor, "a");
  type(editor, "b");
  const first = seen.changes[0];
  const last = seen.changes[1];
  assert.deepEqual(first?.read(), { text: "ab", markers: [] });
  // Read later, it is what the field holds then, and a second read is the same object (nothing is serialized twice).
  assert.equal(last?.read(), last?.read());
  assert.equal(first?.read(), last?.read());
  const before = last?.read();
  type(editor, "c");
  assert.equal(seen.changes[2]?.read().text, "abc");
  assert.notEqual(seen.changes[2]?.read(), before);
  assert.equal(editor.draft(), editor.draft());
});

test("the change says whether the field is empty: an emptied field and a field with only a chip", () => {
  const { editor, seen } = rig();
  type(editor, "a");
  assert.equal(seen.changes.at(-1)?.empty, false);
  editor.input("deleteContentBackward", null);
  assert.equal(seen.changes.at(-1)?.empty, true);
  editor.atom("pic");
  assert.equal(seen.changes.at(-1)?.empty, false);
});

const type = (editor: Editor, text: string) => editor.input("insertText", text);

// ---- row 2: a chip that arrives while an input method composes is not lost

test("a chip that arrives during a composition goes in when it ends, after the composed text", () => {
  const { editor } = rig();
  type(editor, "ab");
  editor.sync(sel(pos(0, 1)));
  editor.compositionStart();
  editor.atom("pic-1");
  assert.deepEqual(markersOf(editor.state.doc), []);
  editor.compositionEnd("日本");
  assert.equal(md(editor.state).includes("日本"), true);
  assert.deepEqual(markersOf(editor.state.doc), ["pic-1"]);
  assert.equal(M.textOf(editor.state.doc.blocks[0] as M.Block), "a日本￼b");
  editor.undo();
  assert.deepEqual(markersOf(editor.state.doc), []);
  assert.equal(M.textOf(editor.state.doc.blocks[0] as M.Block), "a日本b");
});

test("two chips during one composition go in the order they came; one with no text composed goes in at the caret", () => {
  const { editor } = rig();
  editor.compositionStart();
  editor.atom("p1");
  editor.atom("p2");
  editor.compositionEnd("");
  assert.deepEqual(markersOf(editor.state.doc), ["p1", "p2"]);
});

test("a draft the card gave during the composition wins over a chip queued before it", () => {
  const { editor } = rig();
  editor.compositionStart();
  editor.atom("old");
  editor.load(restored("fresh"));
  editor.compositionEnd("x");
  assert.equal(md(editor.state), "fresh");
  assert.deepEqual(markersOf(editor.state.doc), []);
});

test("a chip given after a queued draft, in the same composition, is in the text when it ends; one given before it is not", () => {
  const { editor } = rig();
  editor.compositionStart();
  editor.atom("before");
  editor.load(restored("fresh"));
  editor.atom("pic-after");
  editor.compositionEnd("x");
  assert.deepEqual(markersOf(editor.state.doc), ["pic-after"]);
  assert.equal(M.textOf(editor.state.doc.blocks[0] as M.Block), "fresh￼");
});

test("a chip the card takes back during a composition is not put in when it ends", () => {
  const { editor } = rig();
  editor.compositionStart();
  editor.atom("pic");
  editor.atom("other");
  assert.equal(editor.removeAtom("pic"), true);
  assert.equal(editor.removeAtom("pic"), false);
  editor.compositionEnd("");
  assert.deepEqual(markersOf(editor.state.doc), ["other"]);
});

test("a chip queued in one composition does not wait for the next", () => {
  const { editor } = rig();
  editor.compositionStart();
  editor.atom("p1");
  editor.compositionEnd("a");
  editor.compositionStart();
  editor.compositionEnd("b");
  assert.deepEqual(markersOf(editor.state.doc), ["p1"]);
});

// ---- row 10: leaving the editable state ends a composition

test("a composition aborted over a selected word leaves the word, the history and the card's draft as they were", () => {
  const { editor, seen } = rig();
  type(editor, "hello");
  editor.sync(sel(pos(0, 0), pos(0, 5)));
  const before = editor.state;
  const undos = editor.history.undos.length;
  const changes = seen.changes.length;
  const draws = seen.draws;
  editor.compositionStart();
  editor.abortComposition();
  assert.equal(editor.composing, false);
  assert.equal(editor.state.doc, before.doc);
  assert.equal(md(editor.state), "hello");
  assert.deepEqual(editor.state.sel, before.sel);
  assert.equal(editor.history.undos.length, undos);
  assert.equal(seen.changes.length, changes);
  assert.equal(seen.draws, draws + 1);
  assert.deepEqual(seen.composing, [true, false]);
  // The engine's own compositionend that may come after is a no-op.
  editor.compositionEnd("x");
  assert.equal(md(editor.state), "hello");
});

test("an aborted composition still takes a draft and the chips queued during it", () => {
  const { editor } = rig();
  type(editor, "ab");
  editor.compositionStart();
  editor.atom("p1");
  editor.abortComposition();
  assert.equal(md(editor.state), "ab￼");
  assert.deepEqual(markersOf(editor.state.doc), ["p1"]);
  editor.compositionStart();
  editor.load(restored("fresh"));
  editor.abortComposition();
  assert.equal(md(editor.state), "fresh");
});

test("a composition ended with no text leaves the model as it was and tells the card it is over", () => {
  const { editor, seen } = rig();
  type(editor, "ab");
  const before = editor.state.doc;
  editor.compositionStart();
  editor.compositionEnd("");
  assert.equal(editor.composing, false);
  assert.equal(editor.state.doc, before);
  assert.deepEqual(seen.composing, [true, false]);
  // The engine's own compositionend that comes after is a no-op.
  editor.compositionEnd("zz");
  assert.equal(editor.state.doc, before);
  assert.deepEqual(seen.composing, [true, false]);
});

test("a formatting type of beforeinput says that a tool applied, at a caret and over a selection, so that the card's tool row follows", () => {
  const { editor } = rig();
  type(editor, "ab");
  assert.equal(editor.input("formatBold", null), true);
  assert.equal(editor.input("formatItalic", null), true);
  editor.sync(sel(pos(0, 0), pos(0, 2)));
  assert.equal(editor.input("formatStrikeThrough", null), true);
  assert.equal(editor.input("insertText", "z"), false);
  assert.equal(editor.input("formatUnderline", null), false);
  editor.compositionStart();
  assert.equal(editor.input("formatBold", null), false);
});

// ---- row 14: the format shortcuts are Swift's, and the editor commits the tools' result

const key = (name: string, more: Partial<KeyInfo> = {}): KeyInfo => ({
  key: name,
  shiftKey: false,
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  repeat: false,
  ...more,
});

test("Command-Shift-B and Command-Shift-I are refused as Swift refuses them; Command-B, I, Z, Shift-Z and U keep their meaning", () => {
  assert.equal(shortcutOf(key("b", { shiftKey: true })), undefined);
  assert.equal(shortcutOf(key("B", { shiftKey: true })), undefined);
  assert.equal(shortcutOf(key("i", { shiftKey: true })), undefined);
  assert.equal(shortcutOf(key("b")), "strong");
  assert.equal(shortcutOf(key("I")), "em");
  assert.equal(shortcutOf(key("z")), "undo");
  assert.equal(shortcutOf(key("Z", { shiftKey: true })), "redo");
  assert.equal(shortcutOf(key("u")), "swallow");
  assert.equal(shortcutOf(key("b", { altKey: true })), undefined);
  assert.equal(shortcutOf(key("b", { ctrlKey: true })), undefined);
  assert.equal(shortcutOf(key("b", { metaKey: false })), undefined);
});

const ids: readonly ToolId[] = [
  "strong",
  "em",
  "strike",
  "code",
  "link",
  "p",
  "h1",
  "h2",
  "h3",
  "bullet",
  "number",
  "quote",
  "codeblock",
];

test("every tool through the editor gives what the tools' own operation gives, as one undo step", () => {
  const base = restored("one two three\nfour");
  const selected = { ...state(base), sel: sel(pos(0, 4), pos(0, 7)) };
  for (const id of ids) {
    for (const address of id === "link"
      ? [undefined, null, "https://e.co/x", "nope"]
      : [undefined]) {
      const { editor } = rig();
      editor.state = selected;
      const want = applyTool(selected, id, address);
      const done = editor.tool(id, address);
      assert.equal(done, want !== null, `${id} ${address}`);
      if (want === null) {
        assert.equal(editor.state, selected, `${id} ${address}`);
        continue;
      }
      assert.equal(md(editor.state), md(want), `${id} ${address}`);
      assert.deepEqual(editor.active(), [...ops.active(want)], `${id} ${address}`);
      if (want.doc !== selected.doc) {
        assert.equal(editor.undo(), true, id);
        assert.equal(editor.state.doc, selected.doc, id);
      }
    }
  }
});

test("the old tools do what they did: marks toggle, blocks set, a link takes an address or goes", () => {
  const sample = { ...state(restored("hello")), sel: sel(pos(0, 0), pos(0, 5)) };
  const old = (id: string, address?: string | null) => {
    if (id === "link") {
      if (address === undefined || address === null) return ops.setLink(sample, null);
      const url = ops.linkAddress(address);
      return url === null ? null : ops.setLink(sample, url);
    }
    if (id === "strong" || id === "em" || id === "strike" || id === "code")
      return ops.toggleMark(sample, id);
    return ops.setBlock(sample, id as M.BlockType);
  };
  for (const id of ids.filter((i) => i !== "codeblock")) {
    const { editor } = rig();
    editor.state = sample;
    const want = old(id, id === "link" ? "https://e.co" : undefined);
    assert.equal(editor.tool(id, id === "link" ? "https://e.co" : undefined), true, id);
    assert.equal(md(editor.state), md(want as M.FieldState), id);
  }
});

test("the code block tool makes the block, and it is on in the field's report", () => {
  const { editor } = rig();
  type(editor, "run it");
  assert.equal(editor.tool("codeblock"), true);
  assert.equal(editor.state.doc.blocks[0]?.type, "code");
  assert.ok(editor.active().includes("block:code"));
  assert.equal(editor.tool("codeblock"), true);
  assert.equal(editor.state.doc.blocks[0]?.type, "p");
});

test("a tool during a composition does nothing and says so", () => {
  const { editor } = rig();
  editor.compositionStart();
  assert.equal(editor.tool("strong"), false);
  assert.equal(editor.tool("codeblock"), false);
});

// ---- row 9: the effect of a drop is one the source allows

test("a drop is a copy where the source allows it, else a move, else nothing", () => {
  for (const allowed of ["all", "copy", "copyMove", "copyLink", "uninitialized"])
    assert.equal(dropEffect(allowed), "copy", allowed);
  for (const allowed of ["move", "linkMove"]) assert.equal(dropEffect(allowed), "move", allowed);
  for (const allowed of ["none", "link", "unknown-word"])
    assert.equal(dropEffect(allowed), "none", allowed);
});

// ---- row 7: the suggestion wraps within the field, two lines at most

test("the suggestion's rule wraps, holds two lines of 20 pixels, and is a block beside the label's float, not a float of its own", () => {
  const css = readFileSync(
    join(
      import.meta.dirname,
      "..",
      "..",
      "..",
      "..",
      "desktop",
      "pages",
      "composer",
      "field",
      "chips.css",
    ),
    "utf8",
  );
  const rule = /\.pd-field\.blank\[data-suggestion\]::before\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.ok(rule.length > 0, "the suggestion's rule exists");
  assert.match(rule, /white-space:\s*normal/);
  assert.doesNotMatch(rule, /nowrap/);
  assert.match(rule, /max-width:\s*100%/);
  assert.match(rule, /(^|[\s;{])height:\s*40px/);
  assert.doesNotMatch(rule, /height:\s*auto/);
  assert.match(rule, /overflow:\s*hidden/);
  // A float is as wide as the field allows, so beside the label it would drop below it; a block with its own context takes the room left.
  assert.match(rule, /float:\s*none/);
  assert.match(rule, /display:\s*block/);
});
