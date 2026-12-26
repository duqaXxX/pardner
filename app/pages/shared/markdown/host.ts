/**
 * What a drawn text asks of its window's host, and nothing else: the page knows no address a text could make it open, so
 * a link passes the address of the parse result's list and the main process checks it again. The host is given by the
 * page that draws the text (`TextHost`), which alone knows what its window may ask; this module holds none.
 */
import { createContext, useContext } from "react";
import type { HostApi } from "../../../host-interface.ts";

export type TextHost = Pick<HostApi, "openLink" | "writeClipboard"> & {
  /**
   * Asks for the window of the table that is piece `piece` of `text`, read as a Markdown file when `file`. Absent in a page that may
   * open no table's window: a wide table then scrolls in its card, since a preview would leave out columns nothing could show.
   */
  openTable?(text: string, piece: number, file?: true): void;
};

/** The host of the texts drawn under it, which each entry that draws a whole text gives. */
export const TextHost = createContext<TextHost | undefined>(undefined);

/** The host of the text that calls it; a text drawn with none throws. */
export function useTextHost(): TextHost {
  const host = useContext(TextHost);
  if (host === undefined) throw new Error("no TextHost is given above this text");
  return host;
}

/**
 * Makes one request and drops the answer. A refusal (an address over the request's length, one the main process will not
 * open) is the host's answer and the page has nothing to do with it, so it is no unhandled rejection; a call that throws
 * before it returns a promise is the same refusal and as quiet.
 */
function send(request: () => Promise<unknown>): void {
  try {
    request().catch(() => {});
  } catch {}
}

/** Asks the host to open `url` in the browser. */
export const openAddress = (host: Pick<HostApi, "openLink">, url: string): void =>
  send(() => host.openLink({ url }));

/** Asks the host to put `text` on the clipboard. */
export const copyText = (host: Pick<HostApi, "writeClipboard">, text: string): void =>
  send(() => host.writeClipboard({ text }));

/** The text host of a window that may open a table's own window, drawn from a message's paragraph size. */
export const withTables = (
  host: Pick<HostApi, "openLink" | "writeClipboard" | "openWindow">,
): TextHost => ({
  openLink: (asked) => host.openLink(asked),
  writeClipboard: (asked) => host.writeClipboard(asked),
  openTable: (text, piece, file) =>
    send(() =>
      host.openWindow({
        content: { kind: "table", text, piece, size: 14, ...(file && { file }) },
      }),
    ),
});
