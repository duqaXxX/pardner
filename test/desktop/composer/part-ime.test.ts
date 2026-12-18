/* A refused picture while an input method composes keeps the composed text (U7b, second code-review and its verdict). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DraftState, HostApi } from "../../../desktop/host-interface.ts";
import { createDrafts } from "../../../desktop/main/composer-drafts.ts";
import { createComposers } from "../../../desktop/pages/composer/view/composers.ts";
import type { PartField, PartPort } from "../../../desktop/pages/composer/view/field-part.ts";
import {
  CHANNEL_PLACE,
  conversation,
  devices,
  id,
  MINE,
  MINI,
  STUDIO,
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
  markers: [],
  files: [],
  generation: 1,
  entries: [],
  window: false,
  ...over,
});

class FakeField implements PartField {
  text = "";
  markers: (string | undefined)[] = [];
  atoms: string[] = [];
  destroyed = false;
  port: PartPort;
  constructor(port: PartPort) {
    this.port = port;
  }
  setDraft(d: { text: string; markers: readonly (string | undefined)[] }) {
    this.text = d.text;
    this.markers = [...d.markers];
  }
  focus() {}
  insertAtom(id: string) {
    this.atoms.push(id);
    this.text += "￼";
    this.markers.push(id);
    this.announce();
  }
  removeAtom(id: string) {
    const i = this.markers.indexOf(id);
    if (i < 0) return false;
    this.markers.splice(i, 1);
    this.text = this.text.replace("￼", "");
    this.announce();
    return true;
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
      read: () => ({ text: this.text, markers: [...this.markers], label: this.port.label()?.id }),
      empty: this.text === "",
    });
  }
  type(text: string) {
    this.text = text;
    this.markers = [];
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
          marker: a.marker,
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

import { Editor } from "../../../desktop/pages/composer/field/editor.ts";
import { restored } from "../../../desktop/pages/composer/field/parse.ts";

class RealField implements PartField {
  editor: Editor;
  port: PartPort;
  constructor(port: PartPort) {
    this.port = port;
    this.editor = new Editor({
      draw: () => {},
      invalidate: () => {},
      changed: (c: any) => port.change(c),
      composing: (on: boolean) => port.composing?.(on),
    } as never);
  }
  setDraft(next: { text: string; markers: readonly (string | undefined)[] }) {
    const held = this.editor.draft();
    const same =
      held.text === next.text &&
      held.markers.length === next.markers.length &&
      held.markers.every((m, i) => m === next.markers[i]);
    if (!same) this.editor.load(restored(next.text, next.markers as never));
  }
  focus() {}
  insertAtom(id: string) {
    this.editor.atom(id);
  }
  removeAtom(id: string) {
    return this.editor.removeAtom(id);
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

test("IME1 a store refusal while the owner composes: the controller's removal queues a draft that replaces the composed text", async () => {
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
  assert.ok(
    controller.get().text.includes("\uFFFC"),
    "the marker is in the text: " + JSON.stringify(controller.get().text),
  );
  ed.compositionStart();
  answer({ is: "refused", line: "A message can hold 10 images at most." });
  await sleep(10);
  r.frame();
  await settle();
  ed.compositionEnd("\u65e5\u672c");
  const draft = ed.draft();
  // The chip of the refused picture stays until the composition is over (the field says no while composing); what the owner typed is never lost.
  assert.equal(
    draft.text,
    "a\uFFFC\u65e5\u672c",
    "the composed text is kept: draft is " + JSON.stringify(draft.text),
  );
});
