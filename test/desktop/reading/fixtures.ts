/**
 * What the reading model's tests build: a link's view of a message, typed as the protocol's `MessageView` so that a drift
 * of its shape fails `tsc` here, and the protocol's fixtures, read where they are.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DevicesState } from "../../../app/host-interface.ts";
import { type ReadingState, setBotLabels } from "../../../app/pages/shared/reading/reading.ts";
import { botLabels } from "../../../app/pages/shared/reading/store.ts";
import type { FileView, MessageView } from "../../../src/protocol/index.ts";
import { head } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** `length` bytes that all hold `value`. */
export const filled = (value: number, length: number): Uint8Array =>
  new Uint8Array(length).fill(value);

/** The hex of `length` bytes that all hold `value`. */
export const hexOf = (value: number, length: number): string =>
  value.toString(16).padStart(2, "0").repeat(length);

/** `reading` with the labels of `list`'s bots, which the page's store takes from the same device list. */
export const labelled = (reading: ReadingState, list: DevicesState | undefined): ReadingState =>
  setBotLabels(reading, botLabels(list?.rows ?? []));

export const CHANNEL = 1;
export const SENDER = 3;
export const NAME = 4;

export interface ViewOptions {
  /** The row of the field table the header names, a text by default. */
  row?: RowName;
  /** Whether it ends what its `re` names, for a row that may. */
  closes?: boolean;
  /** The content: an object is written as JSON, a text is taken as it is, `undefined` is a body that did not open. */
  text?: unknown;
  position?: number;
  files?: FileView[];
  /** A reference as `[sender byte, name byte]`, or `null` for none. */
  thread?: [number, number] | null;
  re?: [number, number] | null;
  to?: number;
  time?: number;
  sender?: number;
  name?: number;
  again?: boolean;
  /** The link's tag of a field message: its slot and its sender's kind of device. */
  field?: MessageView["field"];
}

const reference = ([device, name]: [number, number]) => ({
  device: filled(device, 32),
  name: filled(name, 16),
});

/** One view as the link delivers it. */
export function messageView(options: ViewOptions): MessageView {
  const { text } = options;
  const view: MessageView = {
    do: "message",
    position: options.position ?? 1,
    channel: filled(CHANNEL, 32),
    sender: filled(options.sender ?? SENDER, 32),
    name: filled(options.name ?? NAME, 16),
    epoch: filled(9, 32),
    time: options.time ?? 1_700_000_000_000,
    ...head(options.row ?? "text", options.closes),
    blobs: [],
    again: options.again ?? false,
    ...(options.to !== undefined && { to: filled(options.to, 32) }),
    ...(options.re && { re: reference(options.re) }),
    ...(options.thread && { thread: reference(options.thread) }),
    ...(options.files && { files: options.files }),
    ...(options.field && { field: options.field }),
    ...(text !== undefined && { text: typeof text === "string" ? text : JSON.stringify(text) }),
  };
  return view;
}

/** A file of an opened body; its blob is `blob` repeated. */
export const fileView = (blob: number, name: string, type = "image/png", size = 10): FileView => ({
  blob: filled(blob, 32),
  size,
  type,
  name,
});

/** The cases of a fixture of `test/protocol/<folder>/<name>.json`, as they are. */
export function fixture<T = Record<string, unknown>>(
  folder: "content-vectors" | "vectors",
  name: string,
  key = "cases",
): T[] {
  const file = JSON.parse(
    readFileSync(join(ROOT, "test", "protocol", folder, `${name}.json`), "utf8"),
  );
  return file[key] as T[];
}
