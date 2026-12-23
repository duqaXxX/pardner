/**
 * The mention of a bot (#610) as the owner's keys and clicks make it, with nothing faked between the key and the draft: the real `Editor`,
 * the real `keyAsked` and `decide` (through the part's port), the real part and controller, and the model of the bot list. Only the
 * DOM is missing (`field/input.ts` does with a key what `press` does here: asks the card, and types the key itself when the card does not
 * take it). Each test is named by its id in the design of the round (`actions/plans/2026-12-23-610-mention-transitions-design.md`, 7).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DraftState, HostApi } from "../../../app/host-interface.ts";
import { Editor, type KeyInfo, keyAsked } from "../../../app/pages/composer/field/editor.ts";
import {
  block,
  doc,
  type Pos,
  run,
  type Selection,
  sel,
} from "../../../app/pages/composer/field/model.ts";
import { restored } from "../../../app/pages/composer/field/parse.ts";
import { envOf, isPicking } from "../../../app/pages/composer/model/bots.ts";
import type { Place } from "../../../app/pages/composer/model/place.ts";
import { createComposers } from "../../../app/pages/composer/view/composers.ts";
import { typingOf } from "../../../app/pages/composer/view/controller.ts";
import type { PartField, PartPort } from "../../../app/pages/composer/view/field-part.ts";
import { CHANNEL_PLACE, conversation, devices, id, MINI, STUDIO, threadPlace } from "./rig.ts";
import { withProfile } from "./world.ts";

const settle = () => new Promise<void>((done) => setImmediate(done));

/** The field of a part: a real `Editor` told to the card as `createField` tells it (the draft with its label and its caret). */
class EditorField implements PartField {
  readonly editor: Editor;
  readonly port: PartPort;
  constructor(port: PartPort) {
    this.port = port;
    this.editor = new Editor({
      draw: () => {},
      invalidate: () => {},
      changed: (c) =>
        port.change({
          read: () => ({ ...c.read(), label: port.label()?.id, caret: this.editor.caret() }),
          empty: c.empty,
        }),
      composing: (on) => port.composing?.(on),
    });
  }
  setDraft(next: { text: string }) {
    if (this.editor.draft().text !== next.text) this.editor.load(restored(next.text));
  }
  focus() {}
  caret() {
    return this.editor.caret();
  }
  cut(from: Pos, to: Pos) {
    return this.editor.remove(from, to);
  }
  insert(text: string) {
    if (this.editor.composing) return false;
    this.editor.paste(text);
    return true;
  }
  tool() {
    return true;
  }
  state() {
    return { active: [] as string[] };
  }
  refresh() {}
  destroy() {}
}

const info = (key: string, more: Partial<KeyInfo> = {}): KeyInfo => ({
  key,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  repeat: false,
  ...more,
});

/** One composer on a channel with the bots `mini` and `studio`, and the owner's hands on its field. */
async function composer(place: Place = CHANNEL_PLACE) {
  const frames: (() => void)[] = [];
  const draft: DraftState = {
    text: "",
    files: [],
    generation: 1,
    entries: [],
    window: false,
  };
  const sets: { text: string; label?: string }[] = [];
  const host = {
    draft: async () => draft,
    setDraft: async (a: { text: string; label?: string }) => {
      sets.push({ text: a.text, ...(a.label !== undefined && { label: a.label }) });
      return { kept: true, generation: 1 };
    },
    sendDraft: async () => ({ is: "sent", entry: "e1", generation: 2 }),
    send: async () => ({ is: "queued", name: "ab".repeat(16) }),
    askSetup: async () => ({ is: "opened" }),
    askStart: async () => ({ is: "opened" }),
    removeFile: async () => true,
    dismiss: async () => undefined,
    settled: async () => undefined,
    acknowledgeUndelivered: async () => undefined,
    showEmoji: async () => undefined,
    onComposerChanged: () => () => {},
  } as unknown as HostApi;
  const reading = withProfile(withProfile(conversation(), MINI, { name: "mini" }), STUDIO, {
    name: "studio",
  });
  const composers = createComposers({
    host: host as never,
    world: () => ({ reading, devices: devices(), channels: undefined }),
    changes: () => () => {},
    frame: (run) => {
      frames.push(run);
      return () => void frames.splice(frames.indexOf(run), 1);
    },
    field: {
      make: (_host, port) => {
        field = new EditorField(port);
        return field;
      },
      platform: {
        readBytes: async () => new Uint8Array(),
        decode: async () => ({ width: 1, height: 1 }),
        encode: async () => new Uint8Array(),
      },
    },
  });
  let field!: EditorField;
  const part = composers.part(place);
  part.mount({});
  const controller = composers.of(place);
  await controller.load();
  await settle();
  const { editor, port } = field;
  const frame = () => {
    for (const next of frames.splice(0)) next();
  };
  const hands = {
    editor,
    controller,
    part,
    sets,
    frame,
    text: () => editor.draft().text,
    label: () => controller.get().label,
    /** Whether the bot list is open: the card's reading of its own state, as the card draws it. */
    picking: () => {
      frame();
      return isPicking(typingOf(controller.get()), envOf({ place, reading, devices: devices() }));
    },
    /** A key as `field/input.ts` handles it: the card is asked, and the field types a Space the card did not take. */
    press(key: string, more: Partial<KeyInfo> = {}) {
      const asked = keyAsked(info(key, more), editor.state);
      const taken = asked !== undefined && port.key(asked);
      if (!taken && key === " ") editor.input("insertText", " ");
      return taken;
    },
    /** Types `text` key by key; a Space goes through the card first. */
    type(text: string) {
      for (const ch of text) {
        if (ch === " ") hands.press(" ");
        else editor.input("insertText", ch);
      }
      frame();
    },
    /** Return, as the field does when the card does not take it: a new block with Shift, the card's own otherwise. */
    enter(shift = false) {
      const asked = keyAsked(info("Enter", { shiftKey: shift }), editor.state);
      const taken = asked !== undefined && port.key(asked);
      if (!taken && shift) editor.input("insertLineBreak", null);
      frame();
      return taken;
    },
    escape() {
      const taken = hands.press("Escape");
      frame();
      return taken;
    },
    backspace(times = 1) {
      for (let i = 0; i < times; i++) {
        const asked = keyAsked(info("Backspace"), editor.state);
        if (!(asked && port.key(asked))) editor.input("deleteContentBackward", null);
      }
      frame();
    },
    /** The selection goes to `next` as a click or an arrow key does: the field syncs, the card is told. */
    select(next: Selection) {
      editor.sync(next);
      port.moved?.();
      frame();
    },
    /** The caret goes to block `b`, offset `o`. */
    caretAt(b: number, o: number) {
      hands.select(sel({ b, o }));
    },
    /** A document the owner brought in (a paste of rich text, a drop): the card reads it as any edit. */
    load(next: ReturnType<typeof doc>) {
      editor.load(next);
      port.change({
        read: () => ({ ...editor.draft(), label: undefined, caret: editor.caret() }),
        empty: false,
      });
      frame();
    },
  };
  return hands;
}

test("Space on a whole name after text: the label, the text without the @name, and no space typed", async () => {
  const c = await composer();
  c.type("fix @mini");
  assert.equal(c.picking(), true, "the list is open");
  assert.equal(c.press(" "), true, "the card takes the key");
  c.frame();
  assert.equal(c.label(), id(MINI));
  assert.equal(c.text(), "fix ", "no space typed");
  assert.equal(c.editor.draft().text, c.controller.get().text, "the card holds the field's text");
});

test("invariant 1: a typed `@mini ` mid-text, an undo then a key, a paste and an input method's end make no label", async () => {
  const c = await composer();
  c.type("fix it");
  c.caretAt(0, 4);
  c.type("@mini");
  c.frame();
  c.editor.input("insertText", " ");
  c.frame();
  // The space was typed by the field here: the text says `@mini ` and nothing made a label of it.
  assert.equal(c.label(), undefined);
  assert.equal(c.text(), "fix @mini it");
  c.editor.undo();
  c.frame();
  c.type("x");
  assert.equal(c.label(), undefined, "an undo then a key");
  // A paste of a text holding a mention, in the middle, and over a selection.
  const p = await composer();
  p.type("x ");
  p.editor.paste("@mini y");
  p.frame();
  assert.equal(p.label(), undefined);
  assert.equal(p.text(), "x @mini y");
  p.editor.sync(sel({ b: 0, o: 0 }, { b: 0, o: 2 }));
  p.editor.paste("see @studio now");
  p.frame();
  assert.equal(p.label(), undefined, "over a selection");
  // Several blocks pasted mid-text.
  const q = await composer();
  q.type("a ");
  q.editor.paste("@mini\nfix");
  q.frame();
  assert.equal(q.label(), undefined);
  assert.equal(q.text(), "a @mini\nfix");
  // An input method's end.
  const m = await composer();
  m.type("ab ");
  m.editor.compositionStart();
  m.editor.compositionEnd("@mini ");
  m.frame();
  assert.equal(m.label(), undefined, "an input method ends mid-text");
  assert.equal(m.text(), "ab @mini ");
});

test("D and F2: Space picks, undo gives `fix @mini` back with the list open, the next Space picks again; Escape then Space keeps the text", async () => {
  const c = await composer();
  c.type("fix @mini");
  assert.equal(c.press(" "), true);
  c.frame();
  assert.equal(c.text(), "fix ");
  c.editor.undo();
  c.frame();
  assert.equal(c.text(), "fix @mini", "the undo gave the text back");
  assert.equal(c.picking(), true, "the list is open for it");
  assert.equal(c.press(" "), true, "the next Space picks again");
  c.frame();
  assert.equal(c.text(), "fix ");
  c.editor.undo();
  c.frame();
  assert.equal(c.escape(), true);
  assert.equal(c.press(" "), false, "the card does not take it after Escape");
  c.frame();
  assert.equal(c.text(), "fix @mini ", "one space, typed by the field");
});

test("F1: `@stu` Escape, `dio notes @mini`, Space: label mini, text `@studio notes `", async () => {
  const c = await composer();
  c.type("@stu");
  assert.equal(c.escape(), true);
  c.type("dio notes @mini");
  assert.equal(c.press(" "), true);
  c.frame();
  assert.equal(c.label(), id(MINI), "the name the owner just typed, not `studio`");
  assert.equal(c.text(), "@studio notes ");
});

test("F3 and F3b: an @name in code is no mention, and a Space after code is the field's", async () => {
  const c = await composer();
  c.load(doc([block("p", [run("run "), run("@mini", { code: true } as never), run(" now")])]));
  c.type(" ");
  assert.equal(c.label(), undefined, "a space after `now` makes no label");
  assert.equal(c.text(), "run `@mini` now ");
  const d = await composer();
  d.load(doc([block("p", [run("run "), run("@mini", { code: true } as never)])]));
  assert.equal(d.editor.caret(), null, "right after code there is no caret to mention at");
  assert.equal(d.press(" "), false);
  d.frame();
  assert.equal(d.label(), undefined);
  assert.equal(d.text(), "run `@mini `", "the field typed the space, which goes on in the code");
  // A name that only looks like one because the code's characters are read as they are: `@min` in code, then `i` outside it.
  const e = await composer();
  e.load(doc([block("p", [run("run "), run("@min", { code: true } as never), run("i")])]));
  e.caretAt(0, 9);
  assert.equal(e.picking(), false, "code is never read as `@min`");
  assert.equal(e.press(" "), false);
  e.frame();
  assert.equal(e.label(), undefined);
  assert.equal(e.text(), "run `@min`i ");
  // The caret inside the code: the list never opens on a code character.
  d.caretAt(0, 7);
  assert.equal(d.picking(), false);
});

test("F4: an Escaped name, a click elsewhere and a key far away make no label", async () => {
  const c = await composer();
  c.type("ask @mi");
  c.escape();
  c.type("ni about it");
  c.caretAt(0, 0);
  c.caretAt(0, 18);
  c.type("!");
  assert.equal(c.label(), undefined);
  assert.equal(c.text(), "ask @mini about it!");
});

test("F5: an input method after an Escaped first @ keeps it closed", async () => {
  const c = await composer();
  c.type("@stu");
  c.escape();
  c.editor.compositionStart();
  c.frame();
  c.editor.compositionEnd("");
  c.frame();
  assert.equal(c.picking(), false, "the start's Escape holds through a composition");
  const d = await composer();
  d.type("fix @stu");
  d.escape();
  d.editor.compositionStart();
  d.frame();
  d.editor.compositionEnd("");
  d.frame();
  assert.equal(d.picking(), false, "so does the other kind");
});

test("R1: an @ in a list item takes the other Escape: the list stays closed and no label is made", async () => {
  const c = await composer();
  c.load(doc([block("bullet", [])]));
  c.type("@stu");
  assert.equal(c.picking(), true, "the list opens in the item");
  c.escape();
  c.type("dio");
  assert.equal(c.text(), "- @studio");
  assert.equal(c.picking(), false, "the list stays closed after Escape");
  assert.equal(c.press(" "), false);
  c.frame();
  assert.equal(c.label(), undefined);
  assert.equal(c.text(), "- @studio ");
});

test("R1c: a marked first @ is not the start either: the Escape holds", async () => {
  const c = await composer();
  c.load(doc([block("p", [run("@stu", { strong: true } as never)])]));
  c.caretAt(0, 4);
  assert.equal(c.text().startsWith("@"), false, "the Markdown starts with `**`");
  assert.equal(c.picking(), true);
  c.escape();
  c.editor.input("insertText", "d");
  c.frame();
  assert.equal(c.picking(), false);
});

test("A: Escape on the start's @, a later @ and its Escape, then `!`: no label, the text is kept", async () => {
  const c = await composer();
  c.type("@stu");
  c.escape();
  c.type("dio is down, ping @mi");
  assert.equal(c.picking(), true, "the list opens for the later @");
  c.escape();
  c.type("!");
  assert.equal(c.label(), undefined);
  assert.equal(c.text(), "@studio is down, ping @mi!");
});

test("12: a pick of a later @ keeps the start's Escape: Backspace takes the label away and the declined `@studio` stays text", async () => {
  const c = await composer();
  c.type("@stu");
  c.escape();
  c.type("dio is down, ping @mi");
  assert.equal(c.enter(), true);
  assert.equal(c.label(), id(MINI));
  assert.equal(c.text(), "@studio is down, ping ");
  c.caretAt(0, 0);
  c.backspace();
  assert.equal(c.label(), undefined, "Backspace at the start removed the label");
  c.caretAt(0, 16);
  c.type("x");
  assert.equal(c.label(), undefined, "the Escaped `@studio` is not made the label");
  assert.equal(c.text(), "@studio is down,x ping ");
});

test("13: an Escape on a later @ survives an edit read with no caret (a selection), and a click back to the @word", async () => {
  const c = await composer();
  c.type("fix @stu");
  c.escape();
  c.select(sel({ b: 0, o: 0 }, { b: 0, o: 3 }));
  assert.equal(c.editor.tool("strong"), true);
  c.frame();
  c.caretAt(0, 8);
  assert.equal(c.picking(), false, "the Escape holds through an edit read with no caret");
});

test("B: a pick cuts past the caret only for the whole name of the picked bot", async () => {
  const a = await composer();
  a.type("please fix it");
  a.caretAt(0, 7);
  a.type("@mi");
  assert.equal(a.enter(), true);
  assert.equal(a.label(), id(MINI));
  assert.equal(a.text(), "please fix it");
  const b = await composer();
  b.load(doc([block("p", [run("fix @studio it")])]));
  b.caretAt(0, 7);
  assert.equal(b.enter(), true);
  assert.equal(b.label(), id(STUDIO));
  assert.equal(b.text(), "fix it", "the whole name and one space");
  const d = await composer();
  d.load(doc([block("p", [run("@mifix")])]));
  d.caretAt(0, 3);
  d.enter();
  assert.equal(d.label(), id(MINI));
  assert.equal(d.text(), "fix");
});

test("C: `@mini`, Shift+Return, `fix it` makes the label as at 2068d83c, and so does a pasted `@mini` and a line", async () => {
  const c = await composer();
  c.type("@mini");
  c.enter(true);
  c.type("fix it");
  assert.equal(c.label(), id(MINI));
  assert.equal(c.text(), "fix it");
  const p = await composer();
  p.editor.paste("@mini\nfix");
  p.frame();
  assert.equal(p.label(), id(MINI));
  assert.equal(p.text(), "fix");
  assert.deepEqual(p.editor.state.sel.f, { b: 0, o: 3 }, "the caret is in block 0 after the join");
  // Three blocks pasted: rule 4 cuts block 0 and the caret is in the last block, one up.
  const q = await composer();
  q.editor.paste("@mini\nfix\nmore");
  q.frame();
  assert.equal(q.label(), id(MINI));
  assert.equal(q.text(), "fix\nmore");
  assert.deepEqual(q.editor.state.sel.f, { b: 1, o: 4 });
  // A pasted `@mini fix` converts at the start and not after a word.
  const u = await composer();
  u.editor.paste("@mini fix");
  u.frame();
  assert.deepEqual([u.label(), u.text()], [id(MINI), "fix"]);
});

test("4: a cut during a composition makes no label and the draft is not written over by the one read before the cut", async () => {
  const c = await composer();
  c.editor.input("insertText", "@");
  for (const ch of "mini fix") c.editor.input("insertText", ch);
  c.editor.compositionStart();
  c.frame();
  assert.equal(c.label(), undefined, "the field takes no cut while composing");
  assert.equal(c.text(), "@mini fix");
  c.editor.compositionEnd("!");
  c.frame();
  assert.deepEqual([c.label(), c.text()], [id(MINI), "fix!"], "the next edit makes it");
  // The write order: what the controller holds after the cut is the text after it, as main hears it.
  assert.equal(c.controller.get().text, "fix!");
  await settle();
  c.frame();
  await settle();
  assert.deepEqual(c.sets.at(-1), { text: "fix!", label: id(MINI) });
  // A pick (take() carrying the old label before the cut) leaves the text after the cut too.
  const d = await composer();
  d.type("go @mi");
  d.frame();
  assert.equal(d.enter(), true);
  assert.deepEqual(
    [d.label(), d.controller.get().text, d.controller.get().caret?.offset],
    [id(MINI), "go ", 3],
  );
});

test("R2: Backspace down to `@` in the first line of two blocks, then `m`: the list opens", async () => {
  const c = await composer();
  c.type("@stu");
  c.escape();
  c.enter(true);
  c.type("more");
  c.caretAt(0, 4);
  c.backspace(3);
  assert.equal(c.text(), "@\nmore");
  c.type("m");
  assert.equal(c.picking(), true, "the line became a lone `@`: a new one");
  // And a text of one block, `@stu` Escape, Backspace to `@`.
  const d = await composer();
  d.type("@stu");
  d.escape();
  d.backspace(3);
  d.type("m");
  assert.equal(d.picking(), true);
});

test("N1: an Escaped start `@Studio is down`, the first letter fixed: no label, the text is kept", async () => {
  const c = await composer();
  c.type("@Stu");
  c.escape();
  c.type("dio is down");
  c.caretAt(0, 2);
  c.backspace();
  c.type("s");
  assert.equal(c.label(), undefined);
  assert.equal(c.text(), "@studio is down");
  // A doubled-letter typo, one Backspace.
  const d = await composer();
  d.type("@S");
  d.escape();
  d.type("studio is down");
  assert.equal(d.text(), "@Sstudio is down");
  d.caretAt(0, 2);
  d.backspace();
  assert.equal(d.label(), undefined);
  assert.equal(d.text(), "@studio is down");
});

test("R3: a click elsewhere never releases the start's Escape: an Escaped `@studio is down` is not made a label", async () => {
  const c = await composer();
  c.type("@studio");
  c.escape();
  assert.equal(c.press(" "), false, "Escape held: the Space is typed");
  c.type("is down");
  c.enter(true);
  c.type("more");
  c.caretAt(1, 2);
  c.type("x");
  assert.equal(c.label(), undefined);
  assert.equal(c.text(), "@studio is down\nmoxre");
});

test("F: `@mini` Escape, Backspace to `@`, `studio `: label studio; select-all then `@` reopens the list", async () => {
  const c = await composer();
  c.type("@mini");
  c.escape();
  c.backspace(4);
  assert.equal(c.text(), "@");
  c.type("studio");
  assert.equal(c.picking(), true, "the lone `@` was new: the list reopened");
  assert.equal(c.press(" "), true);
  c.frame();
  assert.equal(c.label(), id(STUDIO));
  const d = await composer();
  d.type("@mini");
  d.escape();
  d.select(sel({ b: 0, o: 0 }, { b: 0, o: 5 }));
  d.editor.input("insertText", "@");
  d.frame();
  assert.equal(d.text(), "@");
  assert.equal(d.picking(), true, "select-all then `@` is a new `@`");
});

test("Space: a Space the card does not take is typed exactly once, and the thread and a lone @ are the field's", async () => {
  const c = await composer();
  c.type("fix @mi");
  assert.equal(c.press(" "), false);
  c.frame();
  assert.equal(c.text(), "fix @mi ", "typed once");
  const t = await composer(threadPlace("a".repeat(64)));
  t.type("fix @mini");
  assert.equal(t.press(" "), false);
  t.frame();
  assert.equal(t.text(), "fix @mini ");
  assert.equal(t.label(), undefined);
  const s = await composer();
  s.type("@mini ");
  assert.deepEqual(
    [s.label(), s.text()],
    [id(MINI), ""],
    "at the start the Space picks, the text is empty",
  );
  // Shift+Space and a Space with Command are the field's own.
  const u = await composer();
  u.type("fix @mini");
  assert.equal(keyAsked(info(" ", { shiftKey: true }), u.editor.state), undefined);
});

test("the mention button types an @ at the caret, with the list open, and an undo gives the @ back as text", async () => {
  const c = await composer();
  c.type("fix");
  assert.equal(c.controller.startMention(), true);
  c.frame();
  assert.equal(c.text(), "fix @");
  assert.equal(c.picking(), true);
  assert.equal(c.enter(), true);
  assert.deepEqual([c.label(), c.text()], [id(MINI), "fix "]);
  c.editor.undo();
  c.frame();
  assert.equal(c.text(), "fix @", "the @ is back as text");
  // Inside a word it splits the word; with a selection, a code block or a composition it does nothing.
  const d = await composer();
  d.type("fix");
  d.caretAt(0, 2);
  assert.equal(d.controller.startMention(), true);
  d.frame();
  assert.equal(d.text(), "fi @x");
  const e = await composer();
  e.type("fix");
  e.select(sel({ b: 0, o: 0 }, { b: 0, o: 3 }));
  assert.equal(e.controller.startMention(), false, "a selection");
  const f = await composer();
  f.load(doc([block("code", [run("x")])]));
  f.caretAt(0, 1);
  assert.equal(f.controller.startMention(), false, "a code block");
  const g = await composer();
  g.type("fix");
  g.editor.compositionStart();
  assert.equal(g.controller.startMention(), false, "an input method");
  assert.equal(g.text(), "fix");
});
