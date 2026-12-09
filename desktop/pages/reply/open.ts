/**
 * Shows a reply whole, in a window of its own (`openWindow(id: WindowID.reply, value:)` of the Swift app). The main process gives each
 * title and output one window.
 */
import type { HostApi } from "../../host-interface.ts";
import type { Reply } from "../shared/rows/line.ts";

/** The most of a title the contract takes (`window:open`), in UTF-16 units. */
const TITLE = 512;

/** A title within the contract's length, never cut between the two halves of a character. */
const cut = (title: string): string =>
  title.length <= TITLE ? title : title.slice(0, TITLE).replace(/[\uD800-\uDBFF]$/, "");

/** What a reply's row calls with its reply. An output past the contract's length is refused, and opens nothing. */
export const opensReply =
  (host: Pick<HostApi, "openWindow">) =>
  ({ title, output }: Reply): void =>
    void host.openWindow({ content: { kind: "reply", title: cut(title), output } }).catch(() => {});
