/**
 * The card's wiring of its field (U7b, `view/field-part.ts`, `keys.ts`, `hint.ts`), with a field of the test's own that records what the card
 * calls on it: the gate on the draft's first read, the keys the card decides, the attach path (a picture is a file like any other: nothing of it
 * goes into the text, and the card shows it in its row, in a tile of its own until the store has answered), the composing and moved states, the place each read is saved under, and
 * the empty field's words. The real field runs in a window (`field/input.window.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { placeKey } from "../../../app/composer-rules.ts";
import {
  type DraftState,
  type HostApi,
  MAX_DRAFT,
  type PickedFile,
} from "../../../app/host-interface.ts";
import type { FieldKey } from "../../../app/pages/composer/field/editor.ts";
import type { Pos } from "../../../app/pages/composer/field/model.ts";
import { STACK_NOTICE } from "../../../app/pages/composer/model/notice.ts";
import { createComposers } from "../../../app/pages/composer/view/composers.ts";
import type { World } from "../../../app/pages/composer/view/controller.ts";
import type { PartField, PartPort } from "../../../app/pages/composer/view/field-part.ts";
import {
  CHANNEL_ID,
  CHANNEL_PLACE,
  conversation,
  devices,
  id,
  MINE,
  MINI,
  STUDIO,
  shows,
  threadPlace,
} from "./rig.ts";
import { hinted, withProfile } from "./world.ts";

// biome-ignore lint/suspicious/noExplicitAny: the host's arguments are read by name in each test, whatever the method
type Args = any;

const settle = () => new Promise<void>((done) => setImmediate(done));

/** A promise settled from outside, to hold a read or a call of the fake host in flight. */
function later<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const state = (over: Partial<DraftState> = {}): DraftState => ({
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
  ...over,
});

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8,
]);

/** A field that records what the card calls on it, in order, in `log` (shared by every field of a rig). */
class FakeField implements PartField {
  readonly drafts: { text: string; typed: boolean | undefined }[] = [];
  readonly cuts: { from: Pos; to: Pos }[] = [];
  active: string[] = [];
  destroyed = false;
  focused = 0;
  refreshed = 0;
  typedText = "";
  /** Where the caret is in the text, or the end; an input method that composes holds the card back from a mention. */
  caretAt: number | undefined = undefined;
  composes = false;

  readonly port: PartPort;
  readonly log: string[];

  constructor(port: PartPort, log: string[]) {
    this.port = port;
    this.log = log;
  }

  setDraft(draft: { text: string }, typed?: boolean) {
    this.typedText = draft.text;
    this.caretAt = undefined;
    this.drafts.push({ text: draft.text, typed });
  }
  focus() {
    this.focused += 1;
  }
  caret() {
    return this.composes
      ? null
      : { block: 0, line: this.typedText, offset: this.caretAt ?? this.typedText.length };
  }
  cut(from: Pos, to: Pos) {
    if (this.composes) return false;
    this.cuts.push({ from, to });
    const at = this.caretAt ?? this.typedText.length;
    this.typedText = this.typedText.slice(0, from.o) + this.typedText.slice(to.o);
    this.caretAt = at >= to.o ? at - (to.o - from.o) : from.o;
    this.announce();
    return true;
  }
  insert(text: string) {
    if (this.composes) return false;
    const at = this.caretAt ?? this.typedText.length;
    this.typedText = this.typedText.slice(0, at) + text + this.typedText.slice(at);
    this.caretAt = at + text.length;
    this.announce();
    return true;
  }
  /** The caret moves with no edit, as the page's selection does. */
  moveTo(offset: number) {
    this.caretAt = offset;
    this.port.moved?.();
  }
  /** An input method begins or ends a composition. */
  compose(on: boolean) {
    this.composes = on;
    this.port.composing?.(on);
  }
  tool(tool: string, address?: string | null) {
    this.log.push(`tool ${tool} ${address}`);
    return true;
  }
  state() {
    return { active: this.active };
  }
  refresh() {
    this.refreshed += 1;
  }
  destroy() {
    this.destroyed = true;
  }
  /** The field announces a change of its text; the thunk reads the field's own text and the label the port says, as the real field's draft does. */
  type(text: string, at?: number) {
    this.typedText = text;
    this.caretAt = at;
    this.announce();
  }
  private announce() {
    this.port.change({
      read: () => ({
        text: this.typedText,
        label: this.port.label()?.id,
        first: this.typedText,
        caret: this.caret(),
      }),
      empty: this.typedText === "",
    });
  }
}
type Fake = FakeField;

function rig(options: { sends?: boolean; expand?: boolean } = {}) {
  const log: string[] = [];
  const calls: { method: string; argument: Args }[] = [];
  const fields: Fake[] = [];
  const frames: (() => void)[] = [];
  const world: { -readonly [K in keyof World]: World[K] } = {
    reading: conversation(),
    devices: devices(),
    channels: undefined,
  };
  const answers = {
    draft: state() as DraftState,
    attach: ((_) => ({ is: "attached", file: { id: "f1", name: "x", type: "x", size: 1 } })) as (
      argument: Args,
    ) => unknown,
    openPanel: null as unknown,
  };
  const record =
    (method: string, answer: (argument?: Args) => unknown) => async (argument?: Args) => {
      calls.push({ method, argument });
      log.push(method);
      return answer(argument);
    };
  const host = {
    draft: record("draft", () => answers.draft),
    setDraft: record("setDraft", () => ({ kept: true, generation: 1 })),
    sendDraft: record("sendDraft", () => ({ is: "sent", entry: "e1", generation: 2 })),
    send: record("send", () => ({ is: "queued", name: "ab".repeat(16) })),
    askSetup: record("askSetup", () => ({ is: "opened" })),
    askStart: record("askStart", () => ({ is: "opened" })),
    removeFile: record("removeFile", () => true),
    dismiss: record("dismiss", () => undefined),
    settled: record("settled", () => undefined),
    acknowledgeUndelivered: record("acknowledgeUndelivered", () => undefined),
    showEmoji: record("showEmoji", () => undefined),
    attach: record("attach", (argument) => answers.attach(argument)),
    openPanel: record("openPanel", () => answers.openPanel),
    onComposerChanged: () => () => {},
  } as unknown as HostApi;
  const reads: string[] = [];
  const numbers = 0;
  // A function the test sets holds the read of the files it answers a promise for, until that is settled.
  const hold: { gate?: (name: string) => Promise<void> | undefined } = {};
  const composers = createComposers({
    host,
    world: () => world,
    changes: () => () => {},
    frame: (run) => {
      frames.push(run);
      return () => void frames.splice(frames.indexOf(run), 1);
    },
    field: {
      make: (_host, port) => {
        const made = new FakeField(port, log);
        fields.push(made);
        return made;
      },
      platform: {
        readBytes: async (file) => {
          reads.push(file.name);
          await hold.gate?.(file.name);
          return new Uint8Array(await file.arrayBuffer());
        },
        // The engine decodes no TIFF.
        decode: async (_bytes, type) =>
          type === "image/tiff" ? undefined : { width: 10, height: 10 },
        encode: async () => Uint8Array.from([9, 9, 9]),
      },
    },
    ...(options.sends !== undefined && { sends: options.sends }),
    ...(options.expand && { expand: () => void log.push("expand") }),
  });
  void numbers;
  return {
    log,
    calls,
    fields,
    frames,
    world,
    answers,
    reads,
    hold,
    composers,
    frame: () => {
      for (const run of frames.splice(0)) run();
    },
    called: (method: string) => calls.filter((c) => c.method === method).map((c) => c.argument),
    /** Mounts the part of a place on a field and gives the draft its first read. */
    async mount(place = CHANNEL_PLACE) {
      const part = composers.part(place);
      const dispose = part.mount({});
      await composers.of(place).load();
      await settle();
      const field = fields.at(-1) as Fake;
      return { part, field, dispose, controller: composers.of(place) };
    },
  };
}

const key = (name: FieldKey["key"], over: Partial<FieldKey> = {}): FieldKey => ({
  key: name,
  shift: false,
  meta: false,
  ctrl: false,
  repeat: false,
  empty: false,
  ...over,
});
const named = (r: ReturnType<typeof rig>) => {
  r.world.reading = withProfile(withProfile(r.world.reading, MINI, { name: "mini" }), STUDIO, {
    name: "studio",
  });
};

// MARK: the gate and the draft

test("the field takes no edit until the draft is read, nor while the composer cannot take text", async () => {
  const r = rig();
  r.answers.draft = state({ text: "kept" });
  const part = r.composers.part(CHANNEL_PLACE);
  part.mount({});
  const field = r.fields[0] as Fake;
  assert.equal(field.port.editable?.(), false, "before the first read");
  field.type("early");
  r.frame();
  assert.equal(r.composers.of(CHANNEL_PLACE).get().text, "", "a keystroke before it is dropped");
  await r.composers.of(CHANNEL_PLACE).load();
  assert.equal(field.port.editable?.(), true);
  r.world.devices = undefined as never;
  assert.equal(field.port.editable?.(), false, "the device list is not read");
  assert.equal(r.composers.part(threadPlace(MINE)).get().composing, false);
});

test("the draft main holds is given to the field, as Markdown to read back, and a typed one as typed", async () => {
  const r = rig();
  r.answers.draft = state({ text: "**kept**" });
  const { field, controller } = await r.mount();
  assert.deepEqual(field.drafts.at(-1), { text: "**kept**", typed: false });
  controller.give("guess");
  assert.deepEqual(field.drafts.at(-1), { text: "guess", typed: true });
  assert.ok(field.refreshed > 0, "the label, the chips and the words are drawn again");
});

test("the label the field draws is the controller's, named as the bot list names the bot", async () => {
  const r = rig();
  named(r);
  const { field, controller } = await r.mount();
  assert.equal(field.port.label(), undefined);
  controller.edit({ read: () => shows({ text: "x", label: id(MINI) }), empty: false });
  controller.flush();
  assert.deepEqual(field.port.label(), { id: id(MINI), name: "@mini" });
});

test("the empty field's words: the channel, the bot to reach, the thread's bot and its guess", async () => {
  const r = rig();
  named(r);
  const channel = await r.mount();
  assert.match(channel.field.port.hint().placeholder, /, or type @ to hand a task to a bot$/);
  channel.controller.edit({
    read: () => shows({ text: "", label: id(MINI) }),
    empty: true,
  });
  channel.controller.flush();
  assert.doesNotMatch(channel.field.port.hint().placeholder, /type @/, "a bot is named already");
  r.world.reading = hinted(r.world.reading, "run the tests");
  const thread = await r.mount(threadPlace(MINE));
  assert.deepEqual(thread.field.port.hint(), {
    placeholder: "Reply to mini",
    suggestion: "run the tests",
  });
  thread.controller.edit({ read: () => shows({ text: "a" }), empty: false });
  thread.controller.flush();
  assert.equal(thread.field.port.hint().suggestion, undefined, "a field with text has none");
});

// MARK: the keys the card decides

test("Return sends the draft, and a held key sends once", async () => {
  const r = rig();
  named(r);
  const { field } = await r.mount();
  field.type("hello");
  assert.equal(field.port.key(key("Enter")), true, "the field makes no line of it");
  await settle();
  assert.equal(r.called("sendDraft").length, 1);
  assert.equal(
    r.called("sendDraft")[0].message.text,
    "hello",
    "the text the frame had not read is sent",
  );
  field.type("again");
  assert.equal(
    field.port.key(key("Enter", { repeat: true })),
    true,
    "a held key makes no line either",
  );
  await settle();
  assert.equal(r.called("sendDraft").length, 1, "and sends nothing: a repeat is no press");
  field.type("once more");
  assert.equal(field.port.key(key("Enter")), true);
  await settle();
  assert.equal(r.called("sendDraft").length, 2);
});

test("Shift-Return is the field's newline, Command-Return is no key in the small composer and sends in the window's", async () => {
  const small = rig();
  const a = await small.mount();
  a.field.type("hello");
  assert.equal(a.field.port.key(key("Enter", { shift: true })), false);
  assert.equal(a.field.port.key(key("Enter", { meta: true })), false);
  assert.equal(small.called("sendDraft").length, 0);
  const window = rig({ sends: false });
  const b = await window.mount();
  b.field.type("hello");
  assert.equal(b.field.port.key(key("Enter")), false, "a new line in the window");
  assert.equal(b.field.port.key(key("Enter", { meta: true })), true);
  await settle();
  assert.equal(window.called("sendDraft").length, 1);
});

test("Return and Tab pick from the open list, Escape closes it, Up and Down move; Right picks nothing", async () => {
  const r = rig();
  named(r);
  const { field, controller } = await r.mount();
  field.type("@");
  r.frame();
  assert.equal(field.port.key(key("ArrowDown")), true);
  assert.equal(controller.get().picker.index, 1);
  assert.equal(field.port.key(key("ArrowRight", { empty: false })), false, "never the list's");
  assert.equal(field.port.key(key("Tab")), true);
  assert.equal(controller.get().label, id(STUDIO));
  assert.equal(r.called("sendDraft").length, 0, "a pick sends nothing");
  assert.equal(field.port.key(key("Backspace")), true, "the label goes, the list can open again");
  field.type("@m");
  r.frame();
  assert.equal(field.port.key(key("Escape")), true);
  assert.equal(field.port.key(key("Enter")), true, "closed: Return sends the `@m` text");
});

test("Tab and Right take the bot's guess in an empty field, and Tab with none is the browser's", async () => {
  const r = rig();
  r.world.reading = hinted(r.world.reading, "run the tests");
  const { field, controller } = await r.mount(threadPlace(MINE));
  assert.equal(field.port.key(key("Tab", { shift: true, empty: true })), false);
  assert.equal(field.port.key(key("Tab", { empty: true })), true);
  assert.equal(controller.get().text, "run the tests");
  assert.equal(controller.get().typed, true);
  assert.equal(field.port.key(key("Tab", { empty: false })), false, "text in the field: no guess");
  const none = await rig().mount();
  assert.equal(none.field.port.key(key("Tab", { empty: true })), false);
  assert.equal(none.field.port.key(key("ArrowRight", { empty: true })), false);
});

test("Backspace at the start takes the label, Control-G opens the window where there is one", async () => {
  const r = rig({ expand: true });
  const { field, controller } = await r.mount();
  controller.edit({ read: () => shows({ text: "x", label: id(MINI) }), empty: false });
  assert.equal(field.port.key(key("Backspace")), true);
  assert.equal(controller.get().label, undefined);
  assert.equal(field.port.key(key("Backspace")), false, "no label to take");
  assert.equal(field.port.key(key("g", { ctrl: true })), true);
  assert.deepEqual(
    r.log.filter((line) => line === "expand"),
    ["expand"],
  );
  const none = await rig().mount();
  assert.equal(none.field.port.key(key("g", { ctrl: true })), false);
});

// MARK: what the toolbar reads

test("an input method composing is told to the card, once for each change", async () => {
  const r = rig();
  const { part, field } = await r.mount();
  let heard = 0;
  part.subscribe(() => {
    heard += 1;
  });
  field.port.composing?.(true);
  field.port.composing?.(true);
  assert.deepEqual([part.get().composing, heard], [true, 1]);
  field.port.composing?.(false);
  assert.deepEqual([part.get().composing, heard], [false, 2]);
});

test("the lit tools follow a move of the caret at once and an edit in the frame, and a tool is run on the field", async () => {
  const r = rig();
  const { part, field } = await r.mount();
  let heard = 0;
  part.subscribe(() => {
    heard += 1;
  });
  field.active = ["strong"];
  field.port.moved?.();
  assert.deepEqual([part.get().active, heard], [["strong"], 1]);
  field.port.moved?.();
  assert.equal(heard, 1, "the same tools are no news");
  field.active = ["strong", "block:quote"];
  field.type("x");
  assert.equal(heard, 1, "an edit does not draw the card on each key");
  r.frame();
  assert.deepEqual([part.get().active, heard], [["strong", "block:quote"], 2]);
  assert.equal(part.tool("link", "example.com"), true);
  assert.ok(r.log.includes("tool link example.com"));
});

// MARK: files

const file = (name: string, bytes: Uint8Array, type: string) =>
  new File([bytes.slice()], name, { type });

test("a pasted picture goes to composer:attach with its thumbnail and no marker, the text stays as typed, and the card has its thumbnail", async () => {
  const r = rig();
  r.answers.attach = (argument) => ({
    is: "attached",
    file: {
      id: "f1",
      name: argument.name,
      type: argument.type,
      size: 16,
      thumbnail: argument.thumbnail,
    },
  });
  const { part, field, controller } = await r.mount();
  field.type("look at this");
  r.frame();
  field.port.files([file("image.png", PNG, "image/png")]);
  await settle();
  const [call] = r.called("attach");
  assert.equal(
    call.name,
    "image-1.png",
    "a picture the clipboard gave bytes of is named by Swift's rule",
  );
  assert.deepEqual(call.place, CHANNEL_PLACE);
  assert.equal("marker" in call, false, "no marker goes to the store");
  assert.deepEqual([...call.thumbnail], [9, 9, 9]);
  assert.equal(controller.get().text, "look at this", "nothing of the picture is in the text");
  assert.equal(field.typedText, "look at this");
  const [held] = controller.get().files;
  assert.equal(controller.get().files.length, 1);
  assert.match(part.thumbnail(held as never) ?? "", /^blob:/);
  assert.equal(
    part.thumbnail({ ...(held as object), id: "other", thumbnail: undefined } as never),
    undefined,
  );
});

test("a picture the store has not answered is a tile of the row, in the order handed over; a file that is no picture is not", async () => {
  const r = rig();
  const answers: ((value: unknown) => void)[] = [];
  r.answers.attach = () =>
    new Promise((done) => {
      answers.push(done);
    }) as never;
  const { part, field, controller } = await r.mount();
  field.port.files([file("a.png", PNG, "image/png")]);
  await settle();
  assert.deepEqual(
    part.get().adding.map((one) => one.name),
    ["a.png"],
  );
  // The tile is a file on its way: no message goes before the store has it.
  field.type("look");
  r.frame();
  assert.equal(part.get().reading, true, "Send is off while a tile is drawn");
  assert.equal(field.port.key(key("Enter")), true);
  await settle();
  assert.equal(r.called("sendDraft").length, 0, "Return sent without the picture");
  answers[0]?.({ is: "refused", line: "no" });
  await settle();
  assert.deepEqual(part.get().adding, []);
  assert.equal(controller.get().notice?.text, "no");
  // A drop of three: the files are handed over one at a time, so the tiles follow the order of the drop.
  field.port.files([
    file("one.png", PNG, "image/png"),
    file("note.txt", Uint8Array.from([1]), ""),
    file("two.png", PNG, "image/png"),
  ]);
  await settle();
  assert.deepEqual(
    part.get().adding.map((one) => one.name),
    ["one.png", "two.png"],
    "a tile for each picture of the drop, none for the text file",
  );
  answers[1]?.({
    is: "attached",
    file: { id: "f1", name: "one.png", type: "image/png", size: 16 },
  });
  await settle();
  assert.deepEqual(
    part.get().adding.map((one) => one.name),
    ["two.png"],
  );
  answers[2]?.({
    is: "attached",
    file: { id: "f2", name: "note.txt", type: "text/plain", size: 1 },
  });
  await settle();
  assert.deepEqual(
    part.get().adding.map((one) => one.name),
    ["two.png"],
  );
  answers[3]?.({
    is: "attached",
    file: { id: "f3", name: "two.png", type: "image/png", size: 16 },
  });
  await settle();
  assert.deepEqual(part.get().adding, []);
  assert.deepEqual(
    controller.get().files.map((one) => one.name),
    ["one.png", "note.txt", "two.png"],
    "the row keeps the order they were held in",
  );
});

test("a file the store refuses adds nothing to the text or the files, and the owner is told why", async () => {
  const r = rig();
  r.answers.attach = () => ({ is: "refused", line: "A message can hold 10 images at most." });
  const { field, controller } = await r.mount();
  field.type("keep");
  r.frame();
  field.port.files([file("a.png", PNG, "image/png")]);
  await settle();
  assert.equal(controller.get().notice?.text, "A message can hold 10 images at most.");
  assert.equal(controller.get().files.length, 0);
  assert.equal(controller.get().text, "keep");
});

test("a call that throws says the file could not be read and leaves the draft as it was", async () => {
  const r = rig();
  r.answers.attach = () => {
    throw new Error("gone");
  };
  const { part, field, controller } = await r.mount();
  field.port.files([file("a.png", PNG, "image/png")]);
  await settle();
  assert.equal(controller.get().notice?.text, "Pardner could not read “a.png”.");
  assert.equal(controller.get().files.length, 0);
  assert.deepEqual(part.get().adding, []);
});

test("a file that is no picture is a chip above the field: no thumbnail, no tile", async () => {
  const r = rig();
  r.answers.attach = (argument) => ({
    is: "attached",
    file: { id: "f2", name: argument.name, type: argument.type, size: 3 },
  });
  const { field, controller } = await r.mount();
  field.port.files([file("notes.txt", Uint8Array.from([1, 2, 3]), "")]);
  await settle();
  const [call] = r.called("attach");
  assert.deepEqual([call.name, call.thumbnail], ["notes.txt", undefined]);
  assert.deepEqual(
    controller.get().files.map((one) => one.name),
    ["notes.txt"],
  );
});

test("files pasted while the composer cannot take text, or after the field is gone, are not read", async () => {
  const r = rig();
  const { field, dispose } = await r.mount();
  r.world.devices = undefined as never;
  field.port.files([file("a.png", PNG, "image/png")]);
  await settle();
  assert.deepEqual([r.reads, r.called("attach")], [[], []]);
  r.world.devices = devices();
  dispose();
  field.port.files([file("a.png", PNG, "image/png")]);
  await settle();
  assert.deepEqual([r.reads, r.called("attach")], [[], []]);
});

test("a read file of a limit's kind is refused with its words and the others stay", async () => {
  const r = rig();
  r.answers.attach = (argument) => ({
    is: "attached",
    file: { id: argument.name, name: argument.name, type: argument.type, size: 3 },
  });
  const { field, controller } = await r.mount();
  const big = Object.defineProperty(file("big.bin", Uint8Array.from([1]), ""), "size", {
    value: 101 * 1024 * 1024,
  });
  field.port.files([big, file("small.txt", Uint8Array.from([1]), "")]);
  await settle();
  assert.deepEqual(
    r.called("attach").map((call) => call.name),
    ["small.txt"],
  );
  assert.match(controller.get().notice?.text ?? "", /over 100 MiB/);
});

test("the open panel's files: a stored file becomes a chip, a picture is made here and attached like a pasted one, a refusal is the notice", async () => {
  const r = rig();
  const picked: PickedFile[] = [
    { is: "attached", file: { id: "s1", name: "a.pdf", type: "application/pdf", size: 5 } },
    { is: "picture", name: "photo.png", type: "image/png", bytes: PNG },
    { is: "refused", name: "b.bin", line: "“b.bin” is over 100 MiB, the most one file can be." },
  ];
  r.answers.openPanel = { picked };
  r.answers.attach = (argument) => ({
    is: "attached",
    file: { id: "s2", name: argument.name, type: argument.type, size: 16 },
  });
  const { part, controller } = await r.mount();
  part.attach();
  await settle();
  assert.deepEqual(r.called("openPanel"), [{ purpose: "attachments", place: CHANNEL_PLACE }]);
  assert.deepEqual(
    controller.get().files.map((one) => one.id),
    ["s1", "s2"],
  );
  assert.equal(r.called("attach")[0].name, "photo.png");
  assert.equal("marker" in r.called("attach")[0], false);
  assert.equal(controller.get().notice?.text, "“b.bin” is over 100 MiB, the most one file can be.");
});

test("a cancelled open panel, and one that fails, change nothing", async () => {
  const r = rig();
  const { part, controller } = await r.mount();
  r.answers.openPanel = null;
  part.attach();
  await settle();
  assert.deepEqual([controller.get().files, controller.get().notice], [[], undefined]);
});

test("a text with a stack of marks is refused whole and the owner is told", async () => {
  const r = rig();
  const { field, controller } = await r.mount();
  assert.equal(field.port.refuses?.("fine"), false);
  assert.equal(field.port.refuses?.(`a${"́".repeat(40)}`), true);
  assert.equal(controller.get().notice?.text, STACK_NOTICE);
});

test("a text that takes the draft past the bound main keeps is refused whole with the words of a message too long, and the bound itself fits", async () => {
  const r = rig();
  const { field, controller } = await r.mount();
  assert.equal(field.port.refuses?.("a".repeat(MAX_DRAFT)), false);
  assert.equal(controller.get().notice, undefined);
  assert.equal(field.port.refuses?.("a".repeat(MAX_DRAFT + 1)), true);
  assert.equal(controller.get().notice?.text, "This message is too long to send.");
  // What the field already holds counts: the controller's text is the field's last read.
  field.type("b".repeat(10));
  r.frame();
  assert.equal(field.port.refuses?.("a".repeat(MAX_DRAFT - 9)), true);
  assert.equal(field.port.refuses?.("a".repeat(MAX_DRAFT - 10)), false);
});

// MARK: the mention button, the place each read belongs to, the end

test("the mention button types the `@` and gives the field the keyboard", async () => {
  const r = rig();
  const { part, field } = await r.mount();
  part.mention();
  assert.equal(field.typedText, "@");
  assert.equal(field.focused, 1);
  const thread = await r.mount(threadPlace(MINE));
  thread.part.mention();
  assert.equal(thread.field.focused, 0, "a thread's `@` is plain text");
});

test("the mention button types at the caret after text, with a space after a word, and the list opens", async () => {
  const r = rig();
  named(r);
  const { part, field, controller } = await r.mount();
  field.type("fix");
  part.mention();
  assert.equal(field.typedText, "fix @");
  assert.equal(field.port.key(key("ArrowDown")), true, "the list is open at once");
  field.type("fix it", 3);
  part.mention();
  assert.equal(field.typedText, "fix @ it");
  field.type("a selection", 3);
  field.compose(true);
  part.mention();
  assert.equal(field.typedText, "a selection", "nothing while an input method composes");
  assert.equal(controller.get().label, undefined);
});

test("a mention mid-text: the list follows the caret, Return picks, the field takes the @name out and is not drawn again", async () => {
  const r = rig();
  named(r);
  const { field, controller } = await r.mount();
  const drawn = field.drafts.length;
  field.type("fix @st it", 7);
  r.frame();
  assert.equal(field.port.key(key("ArrowDown")), true, "the list is open for `@st`");
  field.moveTo(2);
  assert.equal(field.port.key(key("ArrowDown")), false, "the caret left the word: no list");
  field.moveTo(7);
  assert.equal(field.port.key(key("Enter")), true, "back in it: Return picks");
  assert.deepEqual([controller.get().label, controller.get().text], [id(STUDIO), "fix it"]);
  assert.deepEqual(field.cuts, [{ from: { b: 0, o: 4 }, to: { b: 0, o: 8 } }]);
  assert.equal(field.typedText, "fix it");
  assert.equal(field.drafts.length, drawn, "the text was not given to the field again");
  assert.equal(r.called("sendDraft").length, 0, "a pick sends nothing");
});

test("a typed `@name ` becomes the label through the field at the start of the text only, and a composition holds it back", async () => {
  const r = rig();
  named(r);
  const { field, controller } = await r.mount();
  field.type("fix @mini ", 10);
  r.frame();
  assert.deepEqual([controller.get().label, field.typedText], [undefined, "fix @mini "]);
  field.compose(true);
  field.type("@studio go");
  r.frame();
  assert.deepEqual(
    [controller.get().label, field.typedText],
    [undefined, "@studio go"],
    "no mention while an input method holds text",
  );
  field.compose(false);
  field.type("@studio go");
  r.frame();
  assert.deepEqual([controller.get().label, field.typedText], [id(STUDIO), "go"]);
});

test("a Space after a whole name is asked of the card and picks it; any other Space is the field's", async () => {
  const r = rig();
  named(r);
  const { field, controller } = await r.mount();
  field.type("fix @mini");
  r.frame();
  assert.equal(field.port.key(key(" ")), true, "the card takes it: the field types no space");
  assert.deepEqual([controller.get().label, field.typedText], [id(MINI), "fix "]);
  field.type("fix @min");
  r.frame();
  assert.equal(field.port.key(key(" ")), false, "not a whole name: the field types the space");
  assert.equal(controller.get().label, id(MINI));
});

test("a change read after the card moved to another place is saved under the place it was made in", async () => {
  const r = rig();
  const a = await r.mount();
  a.field.type("alpha");
  // The owner moves to another place before the frame: the first card's field goes, the second is made and typed in.
  a.dispose();
  const b = await r.mount(threadPlace(MINE));
  b.field.type("beta");
  r.frame();
  await settle();
  const saved = r.called("setDraft").map((call) => [placeKey(call.place), call.text]);
  assert.deepEqual(saved, [
    [placeKey(CHANNEL_PLACE), "alpha"],
    [placeKey(threadPlace(MINE)), "beta"],
  ]);
  assert.equal(r.composers.of(CHANNEL_PLACE).get().text, "alpha");
  assert.equal(r.composers.of(threadPlace(MINE)).get().text, "beta");
  void CHANNEL_ID;
});

test("taking the field away reads what it announced, drops its listeners and its thumbnails' addresses", async () => {
  const r = rig();
  const { field, dispose, controller } = await r.mount();
  field.type("last words");
  dispose();
  assert.equal(controller.get().text, "last words");
  assert.equal(field.destroyed, true);
  await settle();
  assert.deepEqual(
    r.called("setDraft").map((call) => call.text),
    ["last words"],
  );
  const before = field.refreshed;
  controller.give("later");
  assert.equal(field.refreshed, before, "no draw on a field that is gone");
});

test("no message goes while a file is being read: Return is taken and sends nothing, and the card is told", async () => {
  const r = rig();
  let answer!: (value: unknown) => void;
  r.answers.attach = () =>
    new Promise((done) => {
      answer = done;
    }) as never;
  const { part, field } = await r.mount();
  let heard = 0;
  part.subscribe(() => {
    heard += 1;
  });
  field.type("hello");
  field.port.files([file("notes.txt", Uint8Array.from([1]), "")]);
  await settle();
  assert.equal(part.get().reading, true);
  assert.equal(field.port.key(key("Enter")), true, "no new line either");
  await settle();
  assert.equal(r.called("sendDraft").length, 0);
  answer({ is: "attached", file: { id: "f9", name: "notes.txt", type: "text/plain", size: 1 } });
  await settle();
  assert.equal(part.get().reading, false);
  assert.ok(heard >= 2, "the card heard it begin and end");
  assert.equal(field.port.key(key("Enter")), true);
  await settle();
  assert.equal(r.called("sendDraft").length, 1);
});

// MARK: a file being read, a picture the text no longer names, and what a field that is gone leaves

test("a dropped picture is a tile before it is read, and the tile goes with a file that cannot be read", async () => {
  const r = rig();
  const first = later();
  const second = later();
  r.hold.gate = (name) => (name === "a.png" ? first.promise : second.promise);
  const { part, field, controller } = await r.mount();
  const names = () => part.get().adding.map((one) => one.name);
  field.port.files([file("a.png", PNG, "image/png"), file("b.png", PNG, "image/png")]);
  assert.deepEqual(names(), ["a.png", "b.png"], "at the drop");
  first.reject(new Error("gone"));
  await settle();
  assert.deepEqual(names(), ["b.png"], "the other is still being read");
  assert.match(controller.get().notice?.text ?? "", /^$/, "the notice comes when the drop ends");
  second.resolve();
  await settle();
  assert.deepEqual(names(), []);
  assert.match(controller.get().notice?.text ?? "", /a\.png/);
});

test("a picture the page writes again has its tile from the drop, and one it cannot decode leaves a chip", async () => {
  const r = rig();
  const reading = later();
  r.hold.gate = () => reading.promise;
  r.answers.attach = (argument: Args) =>
    ({ is: "attached", file: { id: argument.name, ...argument, size: 1 } }) as never;
  const { part, field, controller } = await r.mount();
  field.port.files([
    file("a.bmp", Uint8Array.from([1]), "image/bmp"),
    file("b.tif", Uint8Array.from([2]), "image/tiff"),
  ]);
  assert.deepEqual(
    part.get().adding.map((one) => one.name),
    ["a.bmp", "b.tif"],
  );
  reading.resolve();
  await settle();
  assert.deepEqual(part.get().adding, []);
  assert.deepEqual(
    controller.get().files.map((one) => one.type),
    ["image/jpeg", "image/tiff"],
  );
});

test("a second drop waits for the first, so that no picture takes the number of an earlier tile", async () => {
  const r = rig();
  const first = later();
  r.hold.gate = (name) => (name === "a.png" ? first.promise : undefined);
  const { part, field } = await r.mount();
  field.port.files([file("a.png", PNG, "image/png")]);
  field.port.files([file("b.png", PNG, "image/png")]);
  await settle();
  assert.deepEqual(
    part.get().adding.map((one) => one.name),
    ["a.png", "b.png"],
  );
  assert.equal(r.called("attach").length, 0, "the second was handed over first");
  first.resolve();
  await settle();
  assert.deepEqual(
    r.called("attach").map((one: Args) => one.name),
    ["a.png", "b.png"],
  );
  assert.equal(part.get().reading, false);
});

test("no message goes from the first moment a file is being read: its read, not only its hand-over, and between the files of a drop", async () => {
  const r = rig();
  const reading = later();
  r.hold.gate = () => reading.promise;
  const { part, field } = await r.mount();
  field.type("look at this");
  r.frame();
  field.port.files([file("a.png", PNG, "image/png")]);
  await settle();
  assert.equal(r.called("attach").length, 0, "the read has not ended");
  assert.equal(part.get().reading, true, "the Send button is off from the start of the read");
  assert.equal(field.port.key(key("Enter")), true);
  await settle();
  assert.equal(r.called("sendDraft").length, 0, "Return sent without the file");
  reading.resolve();
  await settle();
  assert.equal(part.get().reading, false);
  assert.equal(r.called("attach").length, 1);
  assert.equal(field.port.key(key("Enter")), true);
  await settle();
  assert.equal(r.called("sendDraft").length, 1);
  assert.equal(r.called("sendDraft")[0].files.length, 1, "the file went with the message");

  // Two files of one drop: the second is read after the first is held, and the time between them is a read too.
  const second = later();
  r.hold.gate = (name) => (name === "b.txt" ? second.promise : undefined);
  field.type("again");
  r.frame();
  field.port.files([
    file("a.txt", Uint8Array.from([1]), ""),
    file("b.txt", Uint8Array.from([2]), ""),
  ]);
  await settle();
  assert.equal(r.called("attach").length, 2, "the first of the two is held");
  assert.equal(part.get().reading, true, "the second is still being read");
  field.port.key(key("Enter"));
  await settle();
  assert.equal(r.called("sendDraft").length, 1, "no second send before the drop is held");
  second.resolve();
  await settle();
  assert.equal(part.get().reading, false);
});

test("the open panel's pictures are being read too: no message goes before they are held", async () => {
  const r = rig();
  const reading = later();
  r.hold.gate = () => reading.promise;
  r.answers.openPanel = {
    picked: [{ is: "picture", name: "p.png", type: "image/png", bytes: PNG } as PickedFile],
  };
  const { part, field } = await r.mount();
  field.type("hello");
  r.frame();
  part.attach();
  await settle();
  assert.equal(part.get().reading, true);
  field.port.key(key("Enter"));
  await settle();
  assert.equal(r.called("sendDraft").length, 0);
  reading.resolve();
  await settle();
  assert.equal(part.get().reading, false);
});

test("every image held counts toward the ten, whatever the text holds: deleting the text frees none", async () => {
  const r = rig();
  let next = 0;
  r.answers.attach = (argument) => ({
    is: "attached",
    file: {
      id: `f${++next}`,
      name: argument.name,
      type: argument.type,
      size: 16,
      thumbnail: argument.thumbnail,
    },
  });
  const { field, controller } = await r.mount();
  for (let at = 0; at < 10; at += 1) {
    field.port.files([file(`p${at}.png`, PNG, "image/png")]);
    await settle();
  }
  assert.equal(r.called("attach").length, 10);
  field.port.files([file("late.png", PNG, "image/png")]);
  await settle();
  assert.equal(r.called("attach").length, 10, "ten images are held: the next is refused");
  assert.match(controller.get().notice?.text ?? "", /10 images at most/);
  field.type("");
  r.frame();
  await settle();
  assert.equal(controller.get().files.length, 10);
  field.port.files([file("again.png", PNG, "image/png")]);
  await settle();
  assert.equal(r.called("attach").length, 10, "an empty text frees no image");
  // `Remove` of one does.
  await controller.removeFile("f3");
  field.port.files([file("again.png", PNG, "image/png")]);
  await settle();
  assert.equal(r.called("attach").length, 11);
});

test("a file the store refuses after the field is gone is a notice and changes nothing else", async () => {
  const r = rig();
  const answer = later<unknown>();
  r.answers.attach = () => answer.promise as never;
  const { field, dispose, controller } = await r.mount();
  field.type("kept text");
  r.frame();
  field.port.files([file("a.png", PNG, "image/png")]);
  await settle();
  dispose();
  answer.resolve({ is: "refused", line: "A message can hold 10 images at most." });
  await settle();
  assert.equal(controller.get().text, "kept text");
  assert.equal(controller.get().files.length, 0);
});

test("a thumbnail's address goes when its file leaves the draft, not only when the field goes", async () => {
  const r = rig();
  r.answers.attach = (argument) => ({
    is: "attached",
    file: {
      id: "f1",
      name: argument.name,
      type: argument.type,
      size: 16,
      thumbnail: argument.thumbnail,
    },
  });
  const { part, field, controller } = await r.mount();
  field.port.files([file("a.png", PNG, "image/png")]);
  await settle();
  const held = controller.get().files[0] as never;
  const address = part.thumbnail(held) as string;
  assert.match(address, /^blob:/);
  assert.equal(part.thumbnail(held), address, "made once for the file");
  const revoked: string[] = [];
  const revoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (url: string) => void revoked.push(url);
  try {
    controller.changed(state({ generation: 1, files: [] }));
    assert.deepEqual(revoked, [address], "revoked once the file is gone");
  } finally {
    URL.revokeObjectURL = revoke;
  }
});

test("Command-Return in the window's field picks from the open list and sends nothing, the list being the card's before Send", async () => {
  const r = rig({ sends: false });
  named(r);
  const { field, controller } = await r.mount();
  field.type("@");
  r.frame();
  assert.equal(field.port.key(key("Enter", { meta: true })), true);
  assert.equal(controller.get().label, id(MINI), "the highlighted bot is the label");
  await settle();
  assert.equal(r.called("sendDraft").length, 0);
});
