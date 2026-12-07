/** What each content kind of `window:open` is opened with in the window tests. */
import type { Content } from "../../../desktop/host-interface.ts";

export const ID = "ab".repeat(32);
export const CONTENT: Record<string, Content> = {
  settings: { kind: "settings", pane: "Relay" },
  form: { kind: "form", form: { is: "create" } },
  issue: { kind: "issue", channel: ID, bot: ID },
  reply: { kind: "reply", title: "Title", output: "output of a tool" },
  file: {
    kind: "file",
    channel: ID,
    thread: "t",
    bot: ID,
    source: { is: "path", path: "/srv/a b.txt" },
  },
  table: { kind: "table", text: "| a |", piece: 0, size: 12 },
  composer: { kind: "composer", channel: ID, panel: false },
};
