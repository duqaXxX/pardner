/** What each content kind of `window:open` is opened with in the window tests. */
import type { Content } from "../../../app/host-interface.ts";

export const ID = "ab".repeat(32);
/** A thread's key as the pages hold it: its opening message's sender and name. */
export const keyOf = (n: string) => `${n.repeat(32)}${n.repeat(16)}`;
export const CONTENT: Record<string, Content> = {
  settings: { kind: "settings", pane: "Relay" },
  form: { kind: "form", form: { is: "create" } },
  issue: { kind: "issue", channel: ID, bot: ID, about: { channel: ID } },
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
  thread: { kind: "thread", channel: ID, thread: `${"0a".repeat(32)}${"0b".repeat(16)}` },
};

/** What a file's window is opened with beside its content, as a page writes it: bytes do not go through JSON. */
export const HELD = `{ bytes: new Uint8Array([104, 105, 10]), name: "a b.txt", sender: "Mini", markName: "Mini", isBot: true,
  avatar: new Uint8Array([1, 2]), line: "/srv/a b.txt", read: "3 bytes", note: "Changed after this call" }`;

/** The main page's `window:open` of a content, with the bytes a file's takes. */
export const opening = (content: Content | undefined): string =>
  content?.kind === "file"
    ? `host.openWindow({ content: ${JSON.stringify(content)}, held: ${HELD} })`
    : `host.openWindow(${JSON.stringify({ content })})`;
