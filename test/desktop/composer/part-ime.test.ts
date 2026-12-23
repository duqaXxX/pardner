/* A refused picture while an input method composes touches nothing of the text: the composed text is kept (U7b, second code-review and its verdict; #585 took the picture out of the text). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DraftState, HostApi } from "../../../app/host-interface.ts";
import { createDrafts } from "../../../app/main/composer-drafts.ts";
import { createComposers } from "../../../app/pages/composer/view/composers.ts";
import type { PartField, PartPort } from "../../../app/pages/composer/view/field-part.ts";
import {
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
import { withProfile } from "./world.ts";

const NAMED = false;
const settle = () => new Promise<void>((done) => setImmediate(done));
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8,
]);
const file = (name: string, bytes: Uint8Array, type: string) =>
  new File([bytes.slice()], name, { type });
const state = (over: Partial<DraftState> = {}): DraftState => ({
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
  ...over,
});

class FakeField implements PartField {
  text = "";
  destroyed = false;
  port: PartPort;
  constructor(port: PartPort) {
    this.port = port;
  }
  setDraft(d: { text: string }) {
    this.text = d.text;
  }
  focus() {}
  caret() {
    return null;
  }
  cut() {
    return false;
  }
  insert() {
    return false;
  }
  tool() {
    return true;
  }
  state() {
    return { active: [] };
  }
  refresh() {}
  destroy() {
    this.destroyed = true;
  }
  announce() {
    this.port.change({
      read: () => shows({ text: this.text, label: this.port.label()?.id }),
      empty: this.text === "",
    });
  }
  type(text: string) {
    this.text = text;
    this.announce();
  }
}

function rig(slowRead = 0) {
  const calls: { method: string; argument: any }[] = [];
  const fields: any[] = [];
  const frames: (() => void)[] = [];
  let next = 0;
  const answers = {
    draft: state() as DraftState,
    attach: (a: any) =>
      ({
        is: "attached",
        file: {
          id: `f${++next}`,
          name: a.name,
          type: a.type,
          size: a.bytes.length,
          thumbnail: a.thumbnail,
        },
      }) as unknown,
  };
  const rec = (method: string, answer: (a?: any) => unknown) => async (argument?: any) => {
    calls.push({ method, argument });
    return answer(argument);
  };
  const host = {
    draft: rec("draft", () => answers.draft),
    setDraft: rec("setDraft", () => ({ kept: true, generation: 1 })),
    sendDraft: rec("sendDraft", () => ({ is: "sent", entry: "e1", generation: 2 })),
    send: rec("send", () => ({ is: "queued", name: "ab".repeat(16) })),
    askSetup: rec("askSetup", () => ({ is: "opened" })),
    askStart: rec("askStart", () => ({ is: "opened" })),
    removeFile: rec("removeFile", () => true),
    dismiss: rec("dismiss", () => undefined),
    settled: rec("settled", () => undefined),
    acknowledgeUndelivered: rec("ack", () => undefined),
    showEmoji: rec("emoji", () => undefined),
    attach: rec("attach", (a) => answers.attach(a)),
    openPanel: rec("openPanel", () => null),
    onComposerChanged: () => () => {},
  } as unknown as HostApi;
  const composers = createComposers({
    host: host as never,
    world: () => ({
      reading: NAMED
        ? withProfile(withProfile(conversation(), MINI, { name: "mini" }), STUDIO, {
            name: "studio",
          })
        : conversation(),
      devices: devices(),
      channels: undefined,
    }),
    changes: () => () => {},
    frame: (run) => {
      frames.push(run);
      return () => void frames.splice(frames.indexOf(run), 1);
    },
    field: {
      make: (_h, port) => {
        const f = new RealField(port) as never;
        fields.push(f);
        return f;
      },
      platform: {
        readBytes: async (f: File) => {
          if (slowRead) await sleep(slowRead);
          return new Uint8Array(await f.arrayBuffer());
        },
        decode: async () => ({ width: 10, height: 10 }),
        encode: async () => Uint8Array.from([9, 9, 9]),
      },
    },
  });
  return {
    calls,
    fields,
    frames,
    composers,
    answers,
    frame: () => {
      for (const run of frames.splice(0)) run();
    },
    called: (m: string) => calls.filter((c) => c.method === m).map((c) => c.argument),
    async mount(place = CHANNEL_PLACE) {
      const part = composers.part(place);
      const dispose = part.mount({});
      await composers.of(place).load();
      await settle();
      return { part, field: fields.at(-1) as FakeField, dispose, controller: composers.of(place) };
    },
  };
}

import { Editor } from "../../../app/pages/composer/field/editor.ts";
import type { Pos } from "../../../app/pages/composer/field/model.ts";
import { restored } from "../../../app/pages/composer/field/parse.ts";

class RealField implements PartField {
  editor: Editor;
  port: PartPort;
  constructor(port: PartPort) {
    this.port = port;
    this.editor = new Editor({
      draw: () => {},
      invalidate: () => {},
      // As the real field's `changed` hook tells the card: the draft with the label and the caret it has when it is read.
      changed: (c: any) =>
        port.change({
          read: () => ({ ...c.read(), label: port.label()?.id, caret: this.editor.caret() }),
          empty: c.empty,
        }),
      composing: (on: boolean) => port.composing?.(on),
    } as never);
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

const key = (name: any) => name;

test("IME1 a store refusal while the owner composes: the composed text is kept and the draft holds no trace of the picture", async () => {
  const r = rig();
  let answer!: (v: unknown) => void;
  (r as any).answers.attach = () =>
    new Promise((done) => {
      answer = done;
    });
  const { field, controller } = await r.mount();
  const ed = (field as any).editor as Editor;
  ed.input("insertText", "a");
  r.frame();
  (field as any).port.files([file("a.png", PNG, "image/png")]);
  await sleep(10);
  r.frame();
  await settle();
  assert.equal(controller.get().text, "a", "the picture is not in the text");
  ed.compositionStart();
  answer({ is: "refused", line: "A message can hold 10 images at most." });
  await sleep(10);
  r.frame();
  await settle();
  ed.compositionEnd("\u65e5\u672c");
  assert.equal(ed.draft().text, "a\u65e5\u672c", "the composed text is kept");
});
