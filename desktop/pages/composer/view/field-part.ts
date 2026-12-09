/**
 * The field as the card holds it (plan 12.6, U7b): `createPart` wires the field of `field/` to a place's controller. The field's port is
 * answered here: its change goes to the controller to be read in the frame, its keys are the card's (`keys.ts`), its files are read and attached
 * (a picture's marker is in the field BEFORE `composer:attach` is called, so that a `set` sent between cannot clear it, and the chip goes again when
 * the store refuses the file), and what the controller says (a draft given to the field, the label, a thumbnail, the world) is drawn through
 * `refresh`. The field is not offered before the main process's draft is read, nor while the composer cannot take text. No DOM here: the field
 * is made by `make`, so that Node tests run this with a field of their own.
 */
import type { DraftFile, HostApi } from "../../../host-interface.ts";
import { type Attachment, attachFiles, type Incoming, type Ports } from "../attachments/read.ts";
import type { FieldKey } from "../field/editor.ts";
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

/** The draft the card keeps: the Markdown, the bot's label and the marker of each U+FFFC in order. */
export interface PartDraft {
  readonly text: string;
  readonly label?: string | undefined;
  readonly markers: readonly (string | undefined)[];
}

/** What the card hears of an edit: whether the field is blank now, and the draft to read when it wants it. */
export interface PartChange {
  readonly read: () => PartDraft;
  readonly empty: boolean;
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
  picture(
    id: string,
  ):
    | { readonly thumbnail?: string | undefined; readonly reading?: boolean | undefined }
    | undefined;
  composing?(on: boolean): void;
}

/** What the card calls on the field. */
export interface PartField {
  setDraft(draft: Pick<PartDraft, "text" | "markers">, typed?: boolean): void;
  focus(): void;
  insertAtom(id: string): void;
  removeAtom(id: string): boolean;
  tool(id: ToolId, address?: string | null): boolean;
  state(): { readonly active: readonly string[] };
  refresh(): void;
  destroy(): void;
}

/** What the page gives the registry to make a field: `createField`, and the web platform under the attachments' reading. */
export interface FieldKit {
  // A method, not a property: a field made for an element takes any host the card gives it.
  make(host: object, port: PartPort): PartField;
  platform: Pick<Ports<File>, "readBytes" | "decode" | "encode">;
}

/** What the card reads of the field: the tools that are on at the caret or the selection, and whether an input method composes. */
export interface FieldView {
  readonly active: readonly string[];
  readonly composing: boolean;
  /** A file is being read or handed over: no message goes before it is held (Swift's `attaching`). */
  readonly reading: boolean;
}

export interface FieldPart {
  /** Makes the field in `host`, which React left empty; answers what takes it away. */
  mount(host: object): () => void;
  subscribe(listener: () => void): () => void;
  get(): FieldView;
  /** A tool of the formatting row as one step; false when the link's address is refused or an input method composes. */
  tool(id: ToolId, address?: string | null): boolean;
  focus(): void;
  /** The system's open panel: the files go to the draft, a picture at the caret. */
  attach(): void;
  /** The mention button: the `@` that opens the bot list is typed and the field takes the keys. */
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

/** The engine's own name for a picture that came from the clipboard as bytes (Swift names such a picture `image-N.png`). */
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
  const listeners = new Set<() => void>();
  let field: PartField | undefined;
  let view: FieldView = { active: [], composing: false, reading: false };
  let composing = false;
  let seen = -1;
  let cancelView: (() => void) | undefined;
  // The files being added (the limits count them before main has them), the pictures whose chip waits for its thumbnail, the thumbnails' addresses.
  const adding: { name: string; type: string; size: number }[] = [];
  // The files being read or handed over, from before the first byte is read to the end of the drop: a Return or a Send press meanwhile sends nothing.
  let ingesting = 0;
  const reading = new Set<string>();
  const thumbnails = new Map<string, string>();
  let unnamed = 0;

  const ready = () => {
    const state = controller.get();
    return state.loaded && availabilityOf({ place, ...world() }).is === "ready";
  };

  const update = () => {
    const active = field?.state().active ?? [];
    const busy = adding.length > 0 || ingesting > 0;
    if (
      view.composing === composing &&
      view.reading === busy &&
      view.active.length === active.length &&
      view.active.every((one, at) => one === active[at])
    )
      return;
    view = { active, composing, reading: busy };
    for (const listener of [...listeners]) listener();
  };

  /** What the controller or the world changed is drawn: the draft it gave, the label, the chips, the words of the empty field. */
  const sync = () => {
    if (!field) return;
    const state = controller.get();
    if (state.revision !== seen) {
      seen = state.revision;
      field.setDraft({ text: state.text, markers: state.markers }, state.typed);
    }
    // A thumbnail whose file left the draft (sent, removed) is let go now, not when the field goes.
    for (const [file, address] of thumbnails) {
      if (state.files.some((one) => one.id === file)) continue;
      url.revoke(address);
      thumbnails.delete(file);
    }
    field.refresh();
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
    moved: update,
    composing(on) {
      composing = on;
      update();
    },
    editable: ready,
    label() {
      const id = controller.get().label;
      return id === undefined ? undefined : { id, name: `@${botShown(place, world(), id)}` };
    },
    hint: () => ({
      placeholder: placeholderOf(place, controller.get(), world()),
      suggestion: suggestionOf(place, controller.get(), world())?.shown,
    }),
    picture(id) {
      const file = controller.get().files.find((one) => one.marker === id);
      const thumbnail = file && thumbnailOf(file);
      if (thumbnail !== undefined) return { thumbnail };
      return reading.has(id) ? { reading: true } : undefined;
    },
  };

  const ports: Ports<File> = {
    ...kit.platform,
    ready: () => field !== undefined && ready(),
    held: () => {
      // The files main counts (Swift's `counted`): the chips, and the pictures the text names. One the owner deleted from the text is held
      // for an undo and counts nowhere; the field's last edit is read first, so that a marker just inserted or deleted is judged as it stands.
      controller.read();
      const { files, markers } = controller.get();
      return [
        ...files.filter((file) => file.marker === undefined || markers.includes(file.marker)),
        ...adding,
      ];
    },
    number: () => ++unnamed,
    async attach(file: Attachment) {
      const piece = { name: file.name, type: file.type, size: file.size };
      adding.push(piece);
      update();
      // A picture's marker is in the text first: a `set` sent before main has the file then names it, and main counts the file as pending.
      const marker = file.thumbnail ? crypto.randomUUID() : undefined;
      if (marker !== undefined) {
        reading.add(marker);
        field?.insertAtom(marker);
      }
      try {
        const answer = await host.attach({
          place,
          name: file.name,
          type: file.type,
          bytes: file.bytes,
          ...(file.thumbnail && { thumbnail: file.thumbnail }),
          ...(marker !== undefined && { marker }),
        });
        if (answer.is === "attached") {
          controller.took(answer.file);
          return undefined;
        }
        dropMarker(marker);
        return answer.line;
      } catch (error) {
        dropMarker(marker);
        throw error;
      } finally {
        adding.splice(adding.indexOf(piece), 1);
        update();
        if (marker !== undefined) reading.delete(marker);
        field?.refresh();
      }
    },
  };

  /** A picture the store did not take leaves the text: from the field, or from the draft when the field is gone (a channel switch meanwhile). */
  function dropMarker(marker: string | undefined) {
    if (marker === undefined) return;
    // With the field mounted its answer is final: a `false` is an input method composing, and an edit of the draft then would have the
    // editor queue it and load it in place of the composed text at `compositionend`.
    if (field === undefined) controller.removeMarker(marker);
    else field.removeAtom(marker);
  }

  /** Adds the files in order; the notice of the last that could not be taken is the owner's (Swift shows the last). */
  async function ingest(incoming: readonly Incoming<File>[], notices: string[] = []) {
    // Counted from before the first read to after the last hand-over, also between two files: `adding` is only the one being handed over.
    ingesting += 1;
    try {
      update();
      notices.push(...(await attachFiles(incoming, ports)));
    } finally {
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
      // The main process hands a picture's bytes once: the page makes the thumbnail and attaches it itself, at the caret.
      else pictures.push({ file: new File([one.bytes.slice()], one.name, { type: one.type }) });
    }
    await ingest(pictures, notices);
  }

  return {
    mount(element) {
      field = kit.make(element, port);
      seen = -1;
      const stops = [controller.subscribe(sync), deps.changes(sync)];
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
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: () => view,
    tool(id, address) {
      const done = field?.tool(id, address) ?? false;
      update();
      return done;
    },
    focus: () => field?.focus(),
    attach: () => void choose(),
    mention() {
      if (controller.startMention()) field?.focus();
    },
  };
}
