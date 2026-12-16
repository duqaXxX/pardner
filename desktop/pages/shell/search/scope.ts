/** The scopes of a search (design 2.2): what two of them being the same means, and the ones where the window stands. */
import { type Hex, refOfKey } from "../../shared/reading/ids.ts";
import type { Scope } from "./model.ts";

export const EVERYWHERE: Scope = { is: "everywhere" };

/** Whether two scopes look in the same place. */
export function sameScope(a: Scope, b: Scope): boolean {
  if (a.is === "everywhere" || b.is === "everywhere") return a.is === b.is;
  if (a.channel !== b.channel) return false;
  if (a.is === "channel" || b.is === "channel") return a.is === b.is;
  return a.root.device === b.root.device && a.root.name === b.root.name;
}

/** The scopes of where the window stands, the widest first: the channel shown, then the thread open (by the key of its root); a key that names no message adds none. */
export function placeOf(
  channel: Hex | undefined,
  thread: { channel: Hex; root: string } | undefined,
): Scope[] {
  const scopes: Scope[] = channel === undefined ? [] : [{ is: "channel", channel }];
  const root = thread && refOfKey(thread.root);
  if (thread && root) scopes.push({ is: "thread", channel: thread.channel, root });
  return scopes;
}
