/**
 * Letting a device or a bot in (entry design 6): one text out, the new one's box back, `Add` once its code is typed. The text's
 * secret lives in this process alone, so a quit drops it; the entry is the devices' pending add.
 */
import { bytesEqual, toHex } from "../../src/protocol/bytes.ts";
import {
  ENTRY_HOUR,
  type EntryRequest,
  encodeEntryText,
  entrySealingKey,
  entryTextHash,
  entryToken,
  entryTokenHash,
  openEntryBox,
  readEntryCode,
} from "../../src/protocol/index.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { relayAddress } from "../../src/relay-address.ts";
import type { EntryPage, Results } from "../host-interface.ts";
import type { RelayConnection, RelayEvent } from "./connection.ts";
import type { PairingCore } from "./pairing.ts";
import type { PairingState } from "./pairing-store.ts";

/** What an add made for an open text asks while its turn runs. */
export interface PageAdd<Stale> {
  /** Why nothing may be signed or kept with the text any more, or `undefined` while it stands. */
  stale(): Stale | undefined;
  /** The entry that adds `device` is kept as the pending one. */
  kept(device: string): void;
}

export interface LettingInDeps {
  /** What an act needs: a paired Mac, its connection and the log it read, else `undefined`. */
  ready(): { state: PairingState; link: RelayConnection } | undefined;
  /** Adds what a box holds in a turn of its own, after the checks of every add. */
  add(request: EntryRequest, page: PageAdd<{ is: "ended" }>): Promise<Results["devices:entry-add"]>;
  /** The log read; `undefined` while none is. */
  read(): Extract<RelayEvent, { do: "devices" }> | undefined;
  publish(): void;
}

type Place = { seq: number; prev: Bytes };

/** Another entry holds the place of `entry` in the log `read`: it can never land. */
export const placeTaken = (read: { length: number; last: Bytes }, { seq, prev }: Place): boolean =>
  read.length > seq || (read.length === seq && !bytesEqual(read.last, prev));

interface Page {
  textHash: Bytes;
  tokenHash: Bytes;
  sealingKey: Bytes;
  made: number;
  over: boolean;
  disarm: () => void;
  request?: EntryRequest & { code: Bytes };
  /** The device `Add` kept an entry for. */
  added?: string;
  /** The log read held it. */
  logged?: boolean;
  /** The relay served its first proof. */
  connected?: boolean;
  /** The entry dropped with no answer, which may still land in its place, or `never`. */
  lost?: Place | "never" | undefined;
}

/** The page of the text that lets a device or a bot in, over `core`: one open at a time, in memory alone. */
export function createLettingIn(core: PairingCore, deps: LettingInDeps) {
  let page: Page | undefined;

  const over = (p: Page) => p.over || core.env.host.monotonic() - p.made >= ENTRY_HOUR;

  function step(p: Page): EntryPage["step"] {
    if (!p.added) {
      if (over(p)) return "ended";
      return p.request ? "asked" : "open";
    }
    const read = deps.read();
    p.logged ||= read?.devices.some((d) => toHex(d.id) === p.added) ?? false;
    if (p.logged) return p.connected ? "connected" : "added";
    if (typeof p.lost === "object" && read && placeTaken(read, p.lost)) p.lost = "never";
    return p.lost === "never" ? "not-added" : "adding";
  }

  /** Forgets the text: nobody is added with it any more. False with no page open. */
  function drop(): boolean {
    if (!page) return false;
    page.disarm();
    page = undefined;
    core.connection()?.invite(undefined);
    return true;
  }

  return {
    drop,

    view(): EntryPage | undefined {
      if (!page) return undefined;
      const { request } = page;
      return {
        step: step(page),
        ...(request && { device: { name: request.name, kind: request.device.kind } }),
      };
    },

    open(): Results["devices:entry-open"] {
      const now = deps.ready();
      if (!now?.state.person) return { refused: { is: "not-ready" } };
      const { relay, person } = now.state;
      drop();
      const platform = core.platform();
      const secret = core.env.host.crypto.random(32);
      const entry = {
        address: relayAddress(relay),
        relay: relay.key,
        person,
        secret,
      };
      const text = encodeEntryText(platform, entry);
      const next: Page = {
        textHash: entryTextHash(platform, entry),
        tokenHash: entryTokenHash(platform, entryToken(platform, secret)),
        sealingKey: entrySealingKey(platform, secret),
        made: core.env.host.monotonic(),
        over: false,
        disarm: core.env.host.timer(ENTRY_HOUR, () => {
          next.over = true;
          core.connection()?.invite(undefined); // or each later connection says it again
          deps.publish();
        }),
      };
      page = next;
      now.link.invite(next.tokenHash);
      deps.publish();
      return { text };
    },

    async add(typed: string): Promise<Results["devices:entry-add"]> {
      const p = page;
      if (!p?.request || over(p)) return { refused: { is: "ended" } };
      const code = readEntryCode(typed);
      if (!code || !bytesEqual(code, p.request.code)) return { refused: { is: "wrong-code" } };
      const { device, proof, name } = p.request;
      return deps.add(
        { device, proof, name },
        {
          // Left, replaced or an hour old by the time its turn comes (design 13).
          stale: () => (page === p && !over(p) ? undefined : { is: "ended" }),
          kept: (added) => {
            Object.assign(p, { added, lost: undefined });
            core.connection()?.invite(undefined);
          },
        },
      );
    },

    /** The pending add of `device` is gone: refused, or `entry` dropped with no answer, which may still land. */
    dropped(device: string, entry: Place | "never" = "never"): void {
      if (page && page.added === device) page.lost = entry;
    },

    /** The relay's `invite-is`: a box for the open text, of which the first that opens is shown, or the added device connected. */
    heard(tokenHash: Bytes, box: Bytes | undefined): void {
      if (!page || !bytesEqual(tokenHash, page.tokenHash)) return;
      if (!box) page.connected = true;
      else {
        if (page.request || page.added) return;
        const read = openEntryBox(core.platform(), page.sealingKey, page.textHash, box);
        if (!read.ok) return;
        page.request = { ...read.value.request, code: read.value.code };
      }
      deps.publish();
    },
  };
}
