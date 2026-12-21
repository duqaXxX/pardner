/**
 * The words and facts of a recovery's screens (P9 design 4.3): the
 * refusals, the lines an answer or a missing key needs, the conversations that stay unreadable and the public part as `Copy` gave it.
 * `screen.ts` draws them.
 */
import type { RecoveryStep } from "../../../host-interface.ts";
import { kindName } from "../../settings/devices-words.ts";
import { dated, type Region } from "../../shared/reading/naming.ts";
import type { FieldName } from "./fields.ts";

export const KEEP_KEYS = "Keep every recovery key you have until Pardner says the recovery is done";
export const NOT_PASTED =
  "That text does not hold the three values. Paste the person id, the relay address and the relay key, or type them.";

type Of<S extends RecoveryStep["is"]> = Extract<RecoveryStep, { is: S }>;
type Stretch = Of<"opening">["waiting"][number]["epochs"][number];

/** A key or a channel as these screens name it: its first four bytes in hex. */
export const short = (id: string): string => id.slice(0, 8);

/** `typeAgain`: `Type the key`. `cancel`: no reset is stored. `quit`: nothing can finish this recovery now. */
export const REFUSALS: Record<
  Of<"refused">["why"],
  { title: string; text: string; typeAgain?: true; cancel?: true; quit?: true }
> = {
  "unknown-person": {
    title: "The relay does not know you",
    text: "The relay does not know this person id, or its address is wrong. Check the public part of your recovery key.",
    cancel: true,
  },
  "not-current": {
    title: "This is not your current recovery key",
    text: "This recovery key is not the current one. If you have another recovery key, type it.",
    typeAgain: true,
    cancel: true,
  },
  "made-earlier": {
    title: "This key opens nothing",
    text: "This is the key made in the recovery that stopped. It opens nothing. Type the recovery key you used to start that recovery.",
    typeAgain: true,
    cancel: true,
  },
  "not-the-start-key": {
    title: "Type the key you started with",
    text: "Type the recovery key you used to start this recovery.",
    typeAgain: true,
  },
  "your-new-key": {
    title: "This is your new recovery key",
    text: "This is your new recovery key. Type the recovery key you used to start this recovery.",
    typeAgain: true,
  },
  "not-typed": {
    title: "No recovery key was given",
    text: "Nothing was stopped. Type the recovery key you used to start this recovery, so that Pardner can finish it.",
    typeAgain: true,
  },
  "person-gone": {
    title: "Your relay no longer knows this person",
    text: "Your relay no longer knows this person id, or its address has changed, and this Mac is not one of your devices yet.",
    quit: true,
  },
  "no-longer-current": {
    title: "The relay no longer accepts this key",
    text: "The relay no longer accepts the recovery key you typed, and this Mac is not one of your devices yet. A recovery on another device may have replaced it.",
    quit: true,
  },
  // Before a reset is stored; after, `refusal` in `screen.ts` offers Quit and says nothing of what was sent.
  "older-log": {
    title: "Your relay sent a different list of your devices",
    text: "This list of your devices does not match the one this Mac read from this relay before. The relay may have been put back from a copy, or may be hiding a removal. Recover on another device, or ask whoever runs the relay.",
    cancel: true,
  },
};

/** What `older-log` adds before a reset is stored: after, the reset may already be on the relay. */
export const NOTHING_SENT = "Nothing was sent.";

/** The words of the list `No` opens; a row's own are `listRow`'s. */
export const LIST = {
  no: "Pick the devices you still have. Pardner removes the others.",
  title: "Which of your devices do you still have?",
  leave:
    "Pardner removes every device you leave unticked. A device you removed earlier must not be in this list: if one is, leave it unticked.",
  // No row can name this Mac's earlier keys when their id was never stored.
  unnamed: "Your earlier keys on this Mac may still be active; remove them in Devices if so.",
  alone: "Continue with this Mac alone",
};

/** One row of the list: its kind, where it is in the log, and what leaving it out means where that needs saying. */
export function listRow(row: Of<"ask-devices">["devices"][number], length: number) {
  const entry = `entry ${row.position + 1} of ${length}`;
  const note = row.earlier
    ? "This Mac's earlier keys"
    : row.kind === "bot"
      ? "A bot left out is set up again on its machine."
      : undefined;
  return { kind: kindName(row.kind), entry, ...(note !== undefined && { note }) };
}

/** What a key the past still waits on is asked with. */
export const missingLine = ({ key, isCurrent }: Of<"opening">["waiting"][number]): string =>
  isCurrent
    ? `Type your current recovery key, ${short(key)}, to open the rest of your history.`
    : `Part of your history is sealed to the earlier recovery key ${short(key)}. Type it to open that history.`;

/** What giving a key up says, with the lines of `conversations`. */
export function unreadable(lines: readonly string[]): string {
  const left = lines.length
    ? `These conversations stay unreadable on this device: ${lines.join("; ")}.`
    : "No conversation stays unreadable on this device.";
  return `${left} This may be a recovery key Pardner told you could be destroyed.`;
}

/** The line of the keys that open nothing any more; `undefined` with none. */
export function destroyableLine(keys: readonly string[]): string | undefined {
  if (!keys.length) return undefined;
  const which = keys.length === 1 ? "this recovery key" : "these recovery keys";
  return `You can destroy ${which}: ${keys.map(short).join(", ")}.`;
}

/**
 * The conversations that stay unreadable, one line per run of consecutive epochs of a channel, in the order of their first epoch: the
 * day of the first and of the last message, `dates unknown` when no time was plausible, `no messages` when none was read. The space
 * is no conversation.
 */
export function conversations(
  epochs: readonly Stretch[],
  { locale, timeZone }: Region = {},
): string[] {
  const channels = new Map<string, Stretch[]>();
  for (const epoch of epochs) {
    if (epoch.space) continue;
    const held = channels.get(epoch.channel);
    if (held) held.push(epoch);
    else channels.set(epoch.channel, [epoch]);
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone });
  const day = (ms: number) => date.format(dated(ms));
  return [...channels].flatMap(([channel, held]) => {
    const runs: Stretch[][] = [];
    for (const epoch of held.sort((a, b) => a.place - b.place)) {
      const run = runs.at(-1);
      if (run && run.at(-1)?.place === epoch.place - 1) run.push(epoch);
      else runs.push([epoch]);
    }
    const name = `#${short(channel)}`;
    return runs.map((run) => {
      if (!run.some((epoch) => epoch.unopened.count > 0)) return `${name}, no messages`;
      let [first, last] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
      for (const { unopened } of run) {
        first = Math.min(first, unopened.first ?? first);
        last = Math.max(last, unopened.last ?? last);
      }
      if (!Number.isFinite(first) || !Number.isFinite(last)) return `${name}, dates unknown`;
      const [from, to] = [day(first), day(last)];
      return from === to ? `${name}, on ${from}` : `${name}, from ${from} to ${to}`;
    });
  });
}

/** Every character that ends a line in a pasted text. */
const LINE_BREAK = /[\n\r\v\f\u0085\u2028\u2029]/;

/** Whether a pasted text is more than one value, so that a field is not what it is for. */
export const isBlock = (text: string): boolean => LINE_BREAK.test(text.trim());

/** The three fields as the recovery key's `Copy` gave them: `Person:`, `Relay:` and `Relay key:`, one to a line, any case. */
export function readPublicPart(
  text: string,
): Pick<Record<FieldName, string>, "recoverPerson" | "recoverAddress" | "recoverKey"> | undefined {
  const found = new Map<string, string>();
  for (const line of text.split(LINE_BREAK)) {
    const colon = line.indexOf(":");
    if (colon >= 0)
      found.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  const [person, address, key] = ["person", "relay", "relay key"].map((name) => found.get(name));
  if (person === undefined || address === undefined || key === undefined) return undefined;
  return { recoverPerson: person, recoverAddress: address, recoverKey: key };
}
