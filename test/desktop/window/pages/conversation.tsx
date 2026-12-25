// The test entry of the conversation's column (`conversation/`): the column on a real reading store over the fake host, in a box as
// the frame's centre column is. The test sets what the shell gives it with `show`, and reads which blocks rendered in `__renders`.
// Built with React's profiling build, so that `Profiler` reports; for the tests only, the app's `main` does not import it.
// For the scroll's tests: `__stream` holds the link's events and hands them to the store at a cadence of its own, `__tops` keeps what
// the column told the history of its top row, and `__reveal` sends the column to a thread's message.
// For the menus: each one popped waits in `__menus` until the test answers it, as a native one answers late; `__deletions` keeps the
// deletions asked.
// With `panel`, a second list stands beside the column on the same page (the thread panel's place), made of the column's shared parts: its
// rows are not blocks and `__revealReply` sends it to one.
import "./problems.ts";
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/profiling";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import type { ChannelsState, HostApi, MenuItem, Reading } from "../../../../app/host-interface.ts";
import { BlockRenders } from "../../../../app/pages/conversation/block.tsx";
import { Conversation } from "../../../../app/pages/conversation/conversation.tsx";
import { popRowMenu } from "../../../../app/pages/shared/column/context-menu.ts";
import { createReveal } from "../../../../app/pages/shared/column/reveal.ts";
import { Scroller } from "../../../../app/pages/shared/column/scroller.tsx";
import type { Ask } from "../../../../app/pages/shared/deletion/ask.ts";
import { personDevices } from "../../../../app/pages/shared/deletion/offer.ts";
import { createFileStore } from "../../../../app/pages/shared/files/files.tsx";
import { TextHost, withTables } from "../../../../app/pages/shared/markdown/host.ts";
import type { History } from "../../../../app/pages/shared/reading/history.ts";
import type { Hex } from "../../../../app/pages/shared/reading/ids.ts";
import { shownText } from "../../../../app/pages/shared/reading/naming.ts";
import { startReading } from "../../../../app/pages/shared/reading/store.ts";
import { threadStatus } from "../../../../app/pages/shared/state/control.tsx";
import type { Given } from "../../conversation/given.ts";

declare global {
  var showColumn: (given: Given) => void;
  var __renders: string[];
  var __chosen: { channel: Hex; root: string }[];
  var __askedTasks: [thread: { channel: Hex; root: string }, request: unknown, place: unknown][];
  var __stream: {
    hold(): void;
    next(): void;
    release(every: number): Promise<void>;
    left(): number;
  };
  var __tops: [told: "shown" | "left", channel: Hex][];
  var __reveal: (thread: { channel: Hex; root: string }) => void;
  var __revealReply: (thread: { channel: Hex; root: string }) => void;
  var __menus: { items: MenuItem[]; answer(choice: string | null): void }[];
  var __deletions: Ask[];
  interface Window {
    host: HostApi;
  }
}

const held: Reading[] = [];
let holding = false;
let hear: (event: Reading) => void = () => {};
const host: HostApi = {
  ...window.host,
  onReading: (listener) => {
    hear = listener;
    return window.host.onReading((event) => void (holding ? held.push(event) : listener(event)));
  },
};
globalThis.__stream = {
  hold: () => {
    holding = true;
  },
  next: () => hear(held.shift() as Reading),
  release: (every) =>
    new Promise((resolve) => {
      const timer = setInterval(() => {
        const event = held.shift();
        if (event) return hear(event);
        clearInterval(timer);
        holding = false;
        resolve();
      }, every);
    }),
  left: () => held.length,
};

const store = startReading(host, { messages: true, pages: host });
const history = store.pages as History;
globalThis.__tops = [];
const told = (what: "shown" | "left", { channel }: Parameters<History["leftTop"]>[0]) =>
  void globalThis.__tops.push([what, channel]);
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
globalThis.__reveal = reveal.to;
const replyReveal = createReveal();
globalThis.__revealReply = replyReveal.to;
const files = createFileStore(window.host);
globalThis.__renders = [];
globalThis.__chosen = [];
const measure = (id: string) => void globalThis.__renders.push(id);
const choose = (thread: { channel: Hex; root: string }) => void globalThis.__chosen.push(thread);
globalThis.__askedTasks = [];
const openTask = (thread: { channel: Hex; root: string }, request: unknown, place: unknown) =>
  void globalThis.__askedTasks.push([thread, request, place]);
globalThis.__menus = [];
globalThis.__deletions = [];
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

function Panel({ channel }: { channel: Hex }) {
  const held = useSyncExternalStore(store.subscribe, () =>
    store.snapshot().reading.channels.get(channel),
  );
  const messages = held?.messages ?? [];
  return (
    <section style={{ display: "flex", flexDirection: "column", width: 400, height: "100%" }}>
      <header className="pd-panel-head">Panel head</header>
      <Scroller
        channel={channel}
        keys={messages.map((message) => message.key)}
        reveal={replyReveal}
        onContextMenu={(event) =>
          void popRowMenu(event.target as Element, channel, () => store.snapshot().reading, menus)
        }
      >
        {messages.map((message) => (
          <div key={message.key} className="pd-reply" data-row={message.key}>
            <div className="pd-reply-head">Reply</div>
            <div className="pd-msg-body">panel {shownText(message)}</div>
          </div>
        ))}
      </Scroller>
    </section>
  );
}

// The state's outbox: what `link:channels` last said.
let channels: ChannelsState | undefined;
const linkHeard = new Set<() => void>();
window.host.onChannels((told) => {
  channels = told;
  for (const listener of [...linkHeard]) listener();
});
const states = {
  host: window.host,
  link: {
    get: () => ({ channels }),
    subscribe: (listener: () => void) => {
      linkHeard.add(listener);
      return () => void linkHeard.delete(listener);
    },
  },
};

const root = createRoot(document.getElementById("root") as HTMLElement);
const texts = withTables(window.host);
globalThis.showColumn = ({
  channel,
  open,
  unread,
  detached,
  light = "connected",
  present,
  bots = [],
  faulted = false,
  unreadable = false,
  paged = false,
  panel,
  states: stated = false,
  opensTasks = false,
}) => {
  if (paged) pages.show(channel);
  root.render(
    <TextHost value={texts}>
      <BlockRenders.Provider value={measure}>
        {/* No text of the window's own is selected, as `shell.css` has it. */}
        <main style={{ display: "flex", width: 800, height: "100vh", userSelect: "none" }}>
          <section style={{ display: "flex", flexDirection: "column", width: panel ? 400 : 800 }}>
            <Conversation
              reading={store}
              channel={channel}
              open={open}
              unread={new Set(unread)}
              detached={new Set(detached)}
              presence={{ light, present, activeBots: new Set(bots) }}
              faulted={faulted}
              unreadable={unreadable}
              files={files}
              onOpenThread={choose}
              onOpenTask={opensTasks ? openTask : undefined}
              pages={paged ? pages : undefined}
              reveal={reveal}
              menus={stated ? { ...menus, status: threadStatus(store, states) } : menus}
              states={stated ? states : undefined}
            />
          </section>
          {panel && <Panel channel={channel} />}
        </main>
      </BlockRenders.Provider>
    </TextHost>,
  );
};
document.documentElement.dataset.ready = "true";
