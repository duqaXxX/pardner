/**
 * The field as the card holds it (plan 12.6, U7b): `createPart` wires the field of `field/` to a place's controller. The field's port is
 * answered here: its change goes to the controller to be read in the frame, its keys are the card's (`keys.ts`), its files are read and attached
 * (a picture is a file like any other: nothing of it goes into the text, and the card shows it in its row of attachments), and what the
 * controller says (a draft given to the field, the label, the world) is drawn through `refresh`. The field is not offered before the main process's draft is read, nor while the composer cannot take text. No DOM here: the field
 * is made by `make`, so that Node tests run this with a field of their own.
 */

import { serial } from "../../../../src/serial.ts";
import type { Piece } from "../../../composer-rules.ts";
import type { DraftFile, HostApi } from "../../../host-interface.ts";
import { listenerSet } from "../../shared/store.ts";
import { isPictureType } from "../attachments/kinds.ts";
import {
  type Attachment,
  attachFiles,
  claimedType,
  type Incoming,
  type Ports,
} from "../attachments/read.ts";
import type { FieldKey } from "../field/editor.ts";
import type { Caret, Pos } from "../field/model.ts";
import type { ToolId } from "../field/tools.ts";
import { availabilityOf } from "../model/availability.ts";
import { draftRefused, stackRefused } from "../model/notice.ts";
import type { ComposerHost, Controller, World } from "./controller.ts";
import { botShown, placeholderOf, suggestionOf } from "./hint.ts";
import { decide } from "./keys.ts";

/*
 * The field's own types are `field/field.ts`'s, which draws the page and so is typed with the page's DOM; this file is loaded by the tests that
 * run in Node, which have none. What the part needs of the field is written again here, member for member: the page's type check fails where the
 * two differ (`createField` is assigned to `FieldKit.make` in `web-field.ts`).
 */

/** The draft the card keeps: the Markdown, the bot's label, and where the caret is (as `Field.caret` says). */
export interface PartDraft {
  readonly text: string;
  readonly label?: string | undefined;
  /** Block 0's own line, as `DraftText.first` says. */
  readonly first: string;
  readonly caret: Caret | null;
}

/** What the card hears of an edit: the draft to read when it wants it. */
export interface PartChange {
  readonly read: () => PartDraft;
}

/** What the field asks of the card. */
export interface PartPort {
  key(key: FieldKey): boolean;
  files(files: readonly File[]): void;
  refuses?(text: string): boolean;
  moved?(): void;
  change(change: PartChange): void;
  label(): { readonly id: string; readonly name: string } | undefined;
  hint(): { readonly placeholder: string; readonly suggestion?: string | undefined };
  editable?(): boolean;
  composing?(on: boolean): void;
}

/** What the card calls on the field. */
export interface PartField {
  setDraft(draft: Pick<PartDraft, "text">, typed?: boolean): void;
  focus(): void;
  caret(): Caret | null;
  cut(from: Pos, to: Pos): boolean;
  insert(text: string): boolean;
  tool(id: ToolId, address?: string | null): boolean;
  state(): { readonly active: readonly string[] };
  refresh(): void;
  destroy(): void;
}

/** What the page gives the registry to make a field: `createField`, and the web platform under the attachments' reading. */
export interface FieldKit {
  // A method, not a property: a field made for an element takes any host the card gives it.
  make(host: object, port: PartPort, zone?: object): PartField;
  platform: Pick<Ports<File>, "readBytes" | "decode" | "encode">;
  /** The page's own chooser of files, which `take` then adds as a paste's; a page with none asks the host's open panel. */
  choose?(take: PartPort["files"]): void;
}

/** What the card reads of the field: the tools that are on at the caret or the selection, and whether an input method composes. */
export interface FieldView {
  readonly active: readonly string[];
  readonly composing: boolean;
  /** A file is being read or handed over: no message goes before it is held. */
  readonly reading: boolean;
  /** The pictures on their way, from the drop until held or refused: the row draws a placeholder tile for each, after the images it holds. */
  readonly adding: readonly Piece[];
}

export interface FieldPart {
  /** Makes the field in `host`, which React left empty; answers what takes it away. A file dropped anywhere on `zone` (the card) is the field's. */
  mount(host: object, zone?: object): () => void;
  subscribe(listener: () => void): () => void;
  get(): FieldView;
  /** A tool of the formatting row as one step; false when the link's address is refused or an input method composes. */
  tool(id: ToolId, address?: string | null): boolean;
  focus(): void;
  /** The page's chooser, else the system's open panel: the files go to the draft. */
  attach(): void;
  /** The address of an image's thumbnail, made once for the file and let go when it leaves the draft; none for a file with no thumbnail. */
  thumbnail(file: DraftFile): string | undefined;
  /** The mention button: an `@` that opens the bot list is typed at the caret and the field takes the keys. */
  mention(): void;
}

export type PartHost = ComposerHost & Pick<HostApi, "attach" | "openPanel">;

export interface PartDeps {
  controller: Controller;
  host: PartHost;
  world(): World;
  changes(listener: () => void): () => void;
  /** Calls `run` at the next frame; answers what cancels it. */
  frame(run: () => void): () => void;
  kit: FieldKit;
  /** Return sends, as in the small composer (the default); the window's field makes a line of it and Command-Return sends. */
  sends?: boolean;
  /** Control-G: opens the place's window; none where there is nothing to open. */
  expand?: () => void;
  /** A thumbnail's address: a `blob:` unless a test gives its own. */
  url?: { make(bytes: Uint8Array): string; revoke(url: string): void };
}

/** The engine's own name for a picture that came from the clipboard as bytes (such a picture is named `image-N.png`). */
const GENERIC = /^image\.(png|jpe?g|gif|webp|tiff?|bmp)$/i;

const blobUrls = {
  make: (bytes: Uint8Array) =>
    URL.createObjectURL(new Blob([bytes.slice()], { type: "image/jpeg" })),
  revoke: (url: string) => URL.revokeObjectURL(url),
};

/** The part of one place's composer: made once for the place, mounted on each field the card shows. */
export function createPart(deps: PartDeps): FieldPart {
  const { controller, host, world, kit } = deps;
  const { place } = controller;
  const url = deps.url ?? blobUrls;
  const { subscribe, tell } = listenerSet();
  let field: PartField | undefined;
  let view: FieldView = { active: [], composing: false, reading: false, adding: [] };
  let composing = false;
  let seen = -1;
  let cancelView: (() => void) | undefined;
  // The files being added (the limits count them before main has them) and the thumbnails' addresses.
  const adding: { name: string; type: string; size: number }[] = [];
  // The pictures on their way, from the drop until each is held or refused: the row draws a tile for each.
  const coming = new Map<Incoming<File>, Piece>();
  // The files being read or handed over, from before the first byte is read to the end of the drop: a Return or a Send press meanwhile sends nothing.
  let ingesting = 0;
  // One read at a time, in the order asked: a later drop read first would take the number an earlier tile shows.
  const reads = serial();
  const thumbnails = new Map<string, string>();
  let unnamed = 0;

  const ready = () => {
    const state = controller.get();
    return state.loaded && availabilityOf({ place, ...world() }).is === "ready";
  };

  /** Where the caret is, told to the controller for the bot list: after a move, a composition or a draft given to the field. */
  const caret = () => {
    if (field) controller.caret(field.caret());
  };

  const update = () => {
    const active = field?.state().active ?? [];
    const busy = adding.length > 0 || ingesting > 0;
    const pictures = [...coming.values()];
    if (
      view.composing === composing &&
      view.reading === busy &&
      view.active.length === active.length &&
      view.active.every((one, at) => one === active[at]) &&
      view.adding.length === pictures.length &&
      view.adding.every((one, at) => one === pictures[at])
    )
      return;
    view = { active, composing, reading: busy, adding: pictures };
    tell();
  };

  /** What the controller or the world changed is drawn: the draft it gave, the label, the words of the empty field. */
  const sync = () => {
    if (!field) return;
    const state = controller.get();
    if (state.revision !== seen) {
      seen = state.revision;
      field.setDraft({ text: state.text }, state.typed);
    }
    // A thumbnail whose file left the draft (sent, removed) is let go now, not when the field goes.
    for (const [file, address] of thumbnails) {
      if (state.files.some((one) => one.id === file)) continue;
      url.revoke(address);
      thumbnails.delete(file);
    }
    field.refresh();
    caret();
    update();
  };

  const thumbnailOf = (file: DraftFile): string | undefined => {
    if (!file.thumbnail) return undefined;
    let made = thumbnails.get(file.id);
    if (made === undefined) {
      made = url.make(file.thumbnail);
      thumbnails.set(file.id, made);
    }
    return made;
  };

  const port: PartPort = {
    change(change) {
      controller.edit(change);
      // The row's lit tools follow the edit once a frame, not on each key.
      cancelView ??= deps.frame(() => {
        cancelView = undefined;
        update();
      });
    },
    key: (key) =>
      decide(key, {
        controller,
        sends: deps.sends ?? true,
        expand: deps.expand,
        suggestion: () => suggestionOf(place, controller.get(), world())?.text,
        busy: () => adding.length > 0 || ingesting > 0,
      }),
    files: (files) =>
      void ingest(
        files.map((file) => ({ file, nameless: file.name === "" || GENERIC.test(file.name) })),
      ),
    refuses(text) {
      const why = draftRefused(controller.get().text, text) ?? stackRefused(text);
      if (why !== undefined) controller.notify(why);
      return why !== undefined;
    },
    moved() {
      caret();
      update();
    },
    composing(on) {
      composing = on;
      caret();
      update();
    },
    editable: ready,
    label() {
      const id = controller.get().label;
      return id === undefined ? undefined : { id, name: `@${botShown(world(), id)}` };
    },
    hint: () => ({
      placeholder: placeholderOf(place, controller.get(), world()),
      suggestion: suggestionOf(place, controller.get(), world())?.shown,
    }),
  };

  const ports: Ports<File> = {
    ...kit.platform,
    ready: () => field !== undefined && ready(),
    held: () => [...controller.get().files, ...adding],
    number: () => ++unnamed,
    async attach(file: Attachment, one?: Incoming<File>) {
      const piece = { name: file.name, type: file.type, size: file.size };
      adding.push(piece);
      update();
      try {
        const answer = await host.attach({
          place,
          name: file.name,
          type: file.type,
          bytes: file.bytes,
          ...(file.thumbnail && { thumbnail: file.thumbnail }),
        });
        if (answer.is === "attached") {
          controller.took(answer.file);
          return undefined;
        }
        return answer.line;
      } finally {
        // In the step the file is held, so that the row never draws the picture and its tile.
        if (one) coming.delete(one);
        adding.splice(adding.indexOf(piece), 1);
        update();
      }
    },
    settled(one) {
      coming.delete(one);
      update();
    },
  };

  /** Adds the files in order; the notice of the last that could not be taken is the owner's (the card shows the last). */
  async function ingest(incoming: readonly Incoming<File>[], notices: string[] = []) {
    // Counted from before the first read to after the last hand-over, also between two files: `adding` is only the one being handed over.
    ingesting += 1;
    // By the claimed type, since no byte is read yet: what the page then cannot decode leaves its tile for a chip or a notice.
    for (const one of incoming) {
      const { name, size } = one.file;
      const type = claimedType(one);
      if (isPictureType(type)) coming.set(one, { name, type, size });
    }
    try {
      update();
      notices.push(...(await reads(() => attachFiles(incoming, ports))));
    } finally {
      // The read ends early where the composer stops taking files: those tiles go too.
      for (const one of incoming) coming.delete(one);
      ingesting -= 1;
      update();
    }
    const last = notices.at(-1);
    if (last !== undefined) controller.notify(last);
  }

  async function choose() {
    const answer = await host.openPanel({ purpose: "attachments", place }).catch(() => null);
    if (!answer || !("picked" in answer)) return;
    const notices: string[] = [];
    const pictures: Incoming<File>[] = [];
    for (const one of answer.picked) {
      if (one.is === "attached") controller.took(one.file);
      else if (one.is === "refused") notices.push(one.line);
      // The main process hands a picture's bytes once: the page makes the thumbnail and attaches it itself.
      else pictures.push({ file: new File([one.bytes.slice()], one.name, { type: one.type }) });
    }
    await ingest(pictures, notices);
  }

  return {
    mount(element, zone) {
      field = kit.make(element, port, zone);
      seen = -1;
      const stops = [
        controller.subscribe(sync),
        deps.changes(sync),
        controller.bindField({
          cut: (from, to) => field?.cut(from, to) ?? false,
          insert: (text) => field?.insert(text) ?? false,
        }),
      ];
      sync();
      return () => {
        // What the field announced and the controller has not read is read now, from this field and for this place: a field that is
        // gone is read by no one, and a read left for the frame would be of a field the next place has made its own.
        controller.flush();
        for (const stop of stops) stop();
        cancelView?.();
        cancelView = undefined;
        field?.destroy();
        field = undefined;
        composing = false;
        for (const address of thumbnails.values()) url.revoke(address);
        thumbnails.clear();
        update();
      };
    },
    subscribe,
    get: () => view,
    tool(id, address) {
      const done = field?.tool(id, address) ?? false;
      update();
      return done;
    },
    focus: () => field?.focus(),
    attach: () => (kit.choose ? kit.choose(port.files) : void choose()),
    thumbnail: thumbnailOf,
    mention() {
      if (controller.startMention()) field?.focus();
    },
  };
}
