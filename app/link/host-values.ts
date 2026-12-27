/**
 * The values of the host interface as the package takes them, and the package's as a page does: ids
 * in lowercase hex on one side, bytes on the other.
 */
import { toHex } from "../../src/protocol/bytes.ts";
import type {
  ArrangeAct,
  SearchCandidate,
  SearchFilters,
  SearchScope,
} from "../../src/protocol/index.ts";
import type { Reference } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import type { ArgOf, Candidate, Ref } from "../host-interface.ts";
import { bytesOfHex } from "./store-disk.ts";

/** The bytes of an id the router checked against the contract's shape, so it reads. */
export const bytesOf = (hex: string): Bytes => bytesOfHex(hex) as Uint8Array;

/** A page's message name as the package takes it, in bytes. */
export const referenceOf = (ref: Ref): Reference => ({
  device: bytesOf(ref.device),
  name: bytesOf(ref.name),
});

/** The package's message name as a page reads it, in hex. */
export const hostRef = (ref: Reference): Ref => ({
  device: toHex(ref.device),
  name: toHex(ref.name),
});

/** An act as the link reads it. `null` is "last" for a `before`, "none" for a section and "top level" for a parent. */
export function arrangeAct(act: ArgOf<"sections:arrange">["act"]): ArrangeAct {
  switch (act.is) {
    case "new": {
      const { name, channel, parent } = act;
      return { type: "section-new", name, ...(channel && { channel }), ...(parent && { parent }) };
    }
    case "rename":
      return { type: "section-rename", section: act.section, name: act.name };
    // `parent` is always sent: the link refuses a move without it, never reading it as top level.
    case "move": {
      const { section, parent = null, before = null } = act;
      return { type: "section-move", section, parent, before };
    }
    case "remove":
      return { type: "section-remove", section: act.section };
    case "move-channel": {
      const { channel, section = null, before = null } = act;
      return { type: "channel-move", channel, section, before };
    }
    case "panels":
      return { type: "panels", channel: act.channel };
    case "ask-beside":
      return { type: "ask-beside", ask: act.ask };
    case "notify": {
      const { is: _, ...fields } = act;
      return { type: "notify", ...fields };
    }
  }
}

/** The scope a page asks a search for, as the package takes it. */
export function searchScope(scope: ArgOf<"search:candidates">["scope"]): SearchScope {
  if (scope.is === "everywhere") return {};
  const channel = bytesOf(scope.channel);
  return scope.is === "channel" ? { channel } : { channel, root: referenceOf(scope.root) };
}

/** The authors and the oldest time of a search; an empty list filters no author. */
export const searchFilters = (from: string[], since?: number): SearchFilters => ({
  ...(from.length > 0 && { from: from.map(bytesOf) }),
  ...(since !== undefined && { since }),
});

/** One message a search may open, as a page reads it. */
export const hostCandidate = (c: SearchCandidate): Candidate => ({
  position: c.position,
  channel: toHex(c.channel),
  ...(c.thread && { thread: hostRef(c.thread) }),
  ...(c.root !== undefined && { root: c.root }),
  sender: toHex(c.sender),
  time: c.time,
  kind: c.kind,
  name: toHex(c.name),
});

/** What `setProfile` reads: only the fields edited, so a name changed on another device meanwhile is not sent back. */
export const profilePatch = ({ name, picture }: ArgOf<"profile:set">) => ({
  ...(name !== undefined && { name }),
  ...(picture !== undefined && { icon: picture === "remove" ? null : picture }),
});
