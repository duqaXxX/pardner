/**
 * The files a page has fetched to draw, by channel and blob id (the Swift `ThumbnailStore`, keyed there by blob alone; the
 * link opens a file per channel, so what one channel was told says nothing of another): one fetch a file whoever asks, an image kept
 * as an object URL while a view holds it and within a budget after, its URL revoked when it is dropped, a text's first lines
 * kept in place of its bytes, and the verdict that a blob cannot be drawn kept. A fetch the connection could not make is asked
 * again while a view waits. It lives in the page's memory alone.
 */
import type { HostApi, Results } from "../../../host-interface.ts";
import type { Hex } from "../reading/ids.ts";
import { firstLines, imageType } from "./rules.ts";

/** What a blob turned out to be: an image to draw, a text's first lines (a card's preview), or nothing a page draws. */
export type Made =
  | {
      readonly is: "image";
      readonly url: string;
      readonly width: number;
      readonly height: number;
    }
  | { readonly is: "text"; readonly lines: readonly string[] }
  | { readonly is: "none" };

export interface FileStore {
  /** Whether what `blob` of `channel` is is held now: a view takes it at once, without waiting to be seen. */
  known(channel: Hex, blob: Hex): boolean;
  /**
   * Takes `blob` of `channel` for one view: `tell` gets what it is, at once when it is held and else when the fetch
   * says. The call returned lets it go; an image's URL is good only until then.
   */
  hold(channel: Hex, blob: Hex, tell: (made: Made) => void): () => void;
  /** Forgets every file and revokes its URL, a fetch in flight included: for the end of a pairing, with its views gone. */
  drop(): void;
}

/** The engine's reading of an image's bytes: its size, or a refusal for bytes that do not decode whole. */
export type Measure = (image: Blob) => Promise<{ width: number; height: number }>;

interface Entry {
  readonly holders: Set<(made: Made) => void>;
  made?: Made;
  bytes: number;
}

const NONE: Made = { is: "none" };

const keyOf = (channel: Hex, blob: Hex): string => `${channel} ${blob}`;

/**
 * A store over `host`. `retryMs` is the wait before a fetch is asked again. `most` is the bytes of the files as sent
 * (what the engine decodes of them is its own) past which the images no view holds are dropped; one that a view holds
 * is counted and never dropped.
 */
export function fileStore(
  host: Pick<HostApi, "fetchFile">,
  measure: Measure,
  { retryMs = 3000, most = 64 << 20 } = {},
): FileStore {
  /** In the order they were last let go, the first to be dropped first. */
  const entries = new Map<string, Entry>();
  let kept = 0;

  function trim(): void {
    for (const [key, entry] of entries) {
      if (kept <= most) return;
      if (entry.holders.size > 0 || entry.made?.is !== "image") continue;
      URL.revokeObjectURL(entry.made.url);
      kept -= entry.bytes;
      entries.delete(key);
    }
  }

  function last(key: string, entry: Entry): void {
    entries.delete(key);
    entries.set(key, entry);
    trim();
  }

  /** No URL is made before the bytes say they are an image and the engine has decoded them. */
  async function make(bytes: Uint8Array): Promise<{ made: Made; bytes: number }> {
    const type = imageType(bytes);
    if (type === undefined) {
      const lines = firstLines(bytes);
      return { made: lines ? { is: "text", lines } : NONE, bytes: 0 };
    }
    try {
      // What crossed from the host is a view of an `ArrayBuffer`: no copy is made to say so.
      const image = new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
      const { width, height } = await measure(image);
      const url = URL.createObjectURL(image);
      return { made: { is: "image", url, width, height }, bytes: bytes.length };
    } catch {
      return { made: NONE, bytes: 0 };
    }
  }

  async function read(channel: Hex, blob: Hex, entry: Entry): Promise<void> {
    const key = keyOf(channel, blob);
    for (;;) {
      let answer: Results["files:fetch"];
      try {
        answer = await host.fetchFile({ channel, blob });
      } catch {
        answer = { is: "ended" };
      }
      if (answer.is !== "ended") {
        const result = answer.is === "file" ? await make(answer.bytes) : { made: NONE, bytes: 0 };
        // Dropped while it was read: nothing is kept of it.
        if (entries.get(key) !== entry) {
          if (result.made.is === "image") URL.revokeObjectURL(result.made.url);
          return;
        }
        entry.made = result.made;
        entry.bytes = result.bytes;
        kept += result.bytes;
        for (const tell of entry.holders) tell(result.made);
        if (entry.holders.size === 0) last(key, entry);
        else trim();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, retryMs));
      if (entries.get(key) !== entry) return;
      if (entry.holders.size === 0) {
        // Nobody waits: nothing was learned about the blob, and the next view asks again.
        entries.delete(key);
        return;
      }
    }
  }

  return {
    known: (channel, blob) => entries.get(keyOf(channel, blob))?.made !== undefined,
    hold(channel, blob, tell) {
      const key = keyOf(channel, blob);
      const holder = (made: Made) => tell(made);
      let entry = entries.get(key);
      if (entry) {
        entry.holders.add(holder);
        if (entry.made) holder(entry.made);
      } else {
        entry = { holders: new Set([holder]), bytes: 0 };
        entries.set(key, entry);
        void read(channel, blob, entry);
      }
      const held = entry;
      return () => {
        if (held.holders.delete(holder) && held.holders.size === 0 && entries.get(key) === held)
          last(key, held);
      };
    },
    drop() {
      for (const { made } of entries.values()) {
        if (made?.is === "image") URL.revokeObjectURL(made.url);
      }
      entries.clear();
      kept = 0;
    },
  };
}
