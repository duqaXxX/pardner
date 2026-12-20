// The test entry of the thread column's list (`thread/list.tsx`): the list on a real reading store over the fake host, in a box as the
// frame's panel is. The test sets what the panel gives it with `showList`, and reads which rows rendered in `__renders` (React's
// profiling build, so that `Profiler` reports). `__tops` keeps what the list told the history of its top row, `__revealRow` sends the
// list to one of its rows, each menu popped waits in `__menus` until the test answers it, `__deletions` keeps the deletions asked and
// `__replies` the replies the list asked to show whole. With `composer` the whole panel (`thread/panel.tsx`) stands in the list's place.
import "./problems.ts";
import { createRoot } from "react-dom/profiling";
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import type { HostApi, MenuItem } from "../../../../desktop/host-interface.ts";
import { createReveal } from "../../../../desktop/pages/shared/column/reveal.ts";
import type { Ask } from "../../../../desktop/pages/shared/deletion/ask.ts";
import { personDevices } from "../../../../desktop/pages/shared/deletion/offer.ts";
import { createFileStore } from "../../../../desktop/pages/shared/files/files.tsx";
import type { History } from "../../../../desktop/pages/shared/reading/history.ts";
import type { Hex } from "../../../../desktop/pages/shared/reading/ids.ts";
import type { Message } from "../../../../desktop/pages/shared/reading/message.ts";
import { startReading } from "../../../../desktop/pages/shared/reading/store.ts";
import type { Reply } from "../../../../desktop/pages/shared/rows/line.ts";
import { threadStatus } from "../../../../desktop/pages/shared/state/control.tsx";
import { ThreadList } from "../../../../desktop/pages/thread/list.tsx";
import { ThreadPanel } from "../../../../desktop/pages/thread/panel.tsx";
import { ReplyRenders } from "../../../../desktop/pages/thread/rows.tsx";
import type { ListGiven } from "../../thread/list-given.ts";

declare global {
  var showList: (given: ListGiven) => void;
  var __renders: string[];
  var __tops: [told: "shown" | "left", channel: Hex, thread?: string][];
  var __revealRow: (to: { channel: Hex; root: string }) => void;
  var __menus: { items: MenuItem[]; answer(choice: string | null): void }[];
  /** Whether the menus offer the thread's status. */
  var __status: boolean;
  var __deletions: Ask[];
  var __replies: Reply[];
  interface Window {
    host: HostApi;
  }
}

const store = startReading(window.host, { messages: true, pages: true });
const history = store.pages as History;
globalThis.__tops = [];
const told = (what: "shown" | "left", { channel, thread }: Parameters<History["leftTop"]>[0]) =>
  void globalThis.__tops.push(thread === undefined ? [what, channel] : [what, channel, thread]);
const pages: History = {
  ...history,
  scrolledToTop: (key) => {
    told("shown", key);
    history.scrolledToTop(key);
  },
  leftTop: (key) => {
    told("left", key);
    history.leftTop(key);
  },
};
const reveal = createReveal();
globalThis.__revealRow = reveal.to;
const files = createFileStore(window.host);
globalThis.__renders = [];
const measure = (id: string) => void globalThis.__renders.push(id);
globalThis.__menus = [];
globalThis.__status = false;
globalThis.__deletions = [];
globalThis.__replies = [];
let devices: ReadonlySet<Hex> = new Set();
window.host.onDevices((list) => {
  devices = personDevices(list);
});
const menus = {
  host: {
    popMenu: ({ items }: { items: MenuItem[] }) =>
      new Promise<string | null>((answer) => void globalThis.__menus.push({ items, answer })),
    writeClipboard: window.host.writeClipboard,
  },
  devices: () => devices,
  onDelete: (ask: Ask) => void globalThis.__deletions.push(ask),
};
// The thread's note and status: no outbox here (the head's window tests hold it).
const notes = { host: window.host, link: { get: () => ({}), subscribe: () => () => {} } };
// The `Status` entry only where a test asks for it, so that the other menus are the column's own.
const statuses = threadStatus(store, notes);
const withStatus = {
  ...menus,
  status: {
    ...statuses,
    entry: (channel: Hex, key: string) =>
      globalThis.__status ? statuses.entry(channel, key) : undefined,
  },
};
const onOpenReply = (reply: Reply) => void globalThis.__replies.push(reply);
const card = (request: Message) => <div className="test-card">card of {request.key}</div>;

const root = createRoot(document.getElementById("root") as HTMLElement);
globalThis.showList = ({
  channel,
  thread,
  light = "connected",
  present,
  bots = [],
  paged = false,
  replies = false,
  card: carded = false,
  pending,
  composer,
  width = 480,
}) => {
  if (paged) pages.open({ channel, thread });
  const presence = { light, present, activeBots: new Set(bots) };
  const sending = pending === undefined ? undefined : <div className="test-pending">{pending}</div>;
  root.render(
    <ReplyRenders.Provider value={measure}>
      {/* No text of the window's own is selected, as `shell.css` has it. */}
      <main
        style={{
          display: "flex",
          flexDirection: "column",
          width,
          height: "100vh",
          userSelect: "none",
        }}
      >
        {composer === undefined ? (
          <ThreadList
            reading={store}
            channel={channel}
            thread={thread}
            presence={presence}
            files={files}
            pages={paged ? pages : undefined}
            reveal={reveal}
            menus={withStatus}
            onOpenReply={replies ? onOpenReply : undefined}
            card={carded ? card : undefined}
            pending={sending}
          />
        ) : (
          <ThreadPanel
            reading={store}
            channel={channel}
            thread={thread}
            presence={presence}
            files={files}
            menus={withStatus}
            notes={notes}
            onOpenReply={onOpenReply}
            onClose={() => {}}
            pending={sending}
            composer={<div className="test-composer">{composer}</div>}
          />
        )}
      </main>
    </ReplyRenders.Provider>,
  );
};
document.documentElement.dataset.ready = "true";
