/**
 * What opens a file of a conversation or a thread in the viewer:
 * the click on a message's file, on one of a call's images and on a call's path, and on an agent's step, which shows the agent,
 * for the same bots. A sent file's target is built as the viewer's arrows find it again among the thread's files
 * (`neighbourOf`).
 */
import { type Hex, refOfKey } from "../../shared/reading/ids.ts";
import type { FileInfo, Message } from "../../shared/reading/message.ts";
import type { WorkLine } from "../../shared/reading/thread.ts";
import type { OpenAgent } from "../agent/content.ts";
import { sentFile, type ViewerTarget } from "./model.ts";

/** One for a device list of a pairing: with none, no file, no path and no agent's step is clickable. */
export interface Openers {
  /**
   * The viewer's `open`. A page with no viewer (the phone's) gives none: no file, path or picture is then clickable and no text
   * file's card shows its first lines, and an agent's step still opens.
   */
  readonly open?: (target: ViewerTarget) => void;
  /** The person's active bots, whose calls' paths and agents' steps open. */
  readonly bots: ReadonlySet<Hex>;
  /** Every active device of the person's account, bots included: a text file one of them sent shows its first lines on its card. */
  readonly devices: ReadonlySet<Hex>;
}

/** What the files of `message` take: their click, and whether a text file's card shows its first lines. */
export const messageOpens = (
  opens: Openers | undefined,
  channel: Hex,
  thread: string | undefined,
  { sender, time }: Message,
): { onOpen?: (file: FileInfo) => void; preview?: boolean } =>
  opens?.open
    ? {
        onOpen: (file) => opens.open?.(sentFile(file, { channel, thread, sender, at: time })),
        preview: opens.devices.has(sender),
      }
    : {};

/** The click on one of the images `line` returned. */
export const imageOpens = (
  opens: Openers | undefined,
  channel: Hex,
  thread: string,
  line: WorkLine,
): ((file: FileInfo) => void) | undefined => {
  const open = opens?.open;
  return (
    open &&
    ((file) =>
      open(
        sentFile(file, { channel, thread, sender: line.ref.device, at: line.ended ?? line.time }),
      ))
  );
};

/** The click on the path of `line` and on its `Open file`: none unless the call is done, names a file and is an active bot's. */
export function pathOpens(
  opens: Openers | undefined,
  channel: Hex,
  thread: string,
  line: WorkLine,
): (() => void) | undefined {
  const { path, status } = line.fields;
  const bot = line.ref.device;
  const root = refOfKey(thread);
  const open = opens?.open;
  if (!open || !root || path === undefined || status !== "complete" || !opens.bots.has(bot))
    return undefined;
  return () => open({ from: "call", channel, root, bot, path, lineEnd: line.ended });
}

/** The click on the step of the agent of `line`: none unless it is an active bot's, since the view it shows asks that bot. */
export const agentOpens = (
  opens: Openers | undefined,
  open: OpenAgent | undefined,
  line: WorkLine,
): (() => void) | undefined =>
  open && opens?.bots.has(line.ref.device) ? () => open(line) : undefined;
