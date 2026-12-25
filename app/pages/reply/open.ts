/**
 * Shows what a failed hook said, whole, in a window of its own. The main process gives each
 * title and output one window.
 */
import { prefix } from "../../../src/text.ts";
import type { HostApi } from "../../host-interface.ts";
import type { Reply } from "../shared/rows/line.ts";

/** The most of a title the contract takes (`window:open`), in UTF-16 units. */
const TITLE = 512;

/** What a failed hook's row calls with its words. An output past the contract's length is refused, and opens nothing. */
export const opensReply =
  (host: Pick<HostApi, "openWindow">) =>
  ({ title, output }: Reply): void =>
    void host
      .openWindow({ content: { kind: "reply", title: prefix(title, TITLE), output } })
      .catch(() => {});
