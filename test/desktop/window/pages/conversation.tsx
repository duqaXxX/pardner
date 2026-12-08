// The test entry of the conversation's column (`conversation/`): the column on a real reading store over the fake host, in a box as
// the frame's centre column is. The test sets what the shell gives it with `show`, and reads which blocks rendered in `__renders`.
// Built with React's profiling build, so that `Profiler` reports; for the tests only, the app's `main` does not import it.
// For the scroll's tests: `__stream` holds the link's events and hands them to the store at a cadence of its own, `__tops` keeps what
// the column told the history of its top row, and `__reveal` sends the column to a thread's message.
// For the menus: each one popped waits in `__menus` until the test answers it, as a native one answers late; `__deletions` keeps the
// deletions asked.
import "./problems.ts";
import { createRoot } from "react-dom/profiling";
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import type { HostApi, MenuItem, Reading } from "../../../../desktop/host-interface.ts";
import { BlockRenders } from "../../../../desktop/pages/conversation/block.tsx";
import { Conversation } from "../../../../desktop/pages/conversation/conversation.tsx";
import { createReveal } from "../../../../desktop/pages/conversation/reveal.ts";
import type { Ask } from "../../../../desktop/pages/shared/deletion/ask.ts";
import { personDevices } from "../../../../desktop/pages/shared/deletion/offer.ts";
import { createFileStore } from "../../../../desktop/pages/shared/files/files.tsx";
import type { History } from "../../../../desktop/pages/shared/reading/history.ts";
import type { Hex } from "../../../../desktop/pages/shared/reading/ids.ts";
import { startReading } from "../../../../desktop/pages/shared/reading/store.ts";
import type { Given } from "../../conversation/given.ts";

declare global {
  var showColumn: (given: Given) => void;
  var __renders: string[];
  var __chosen: { channel: Hex; root: string }[];
  var __stream: {
    hold(): void;
    next(): void;
    release(every: number): Promise<void>;
    left(): number;
  };
  var __tops: [told: "shown" | "left", channel: Hex][];
  var __reveal: (thread: { channel: Hex; root: string }) => void;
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

const store = startReading(host, { messages: true, pages: true });
const history = store.pages as History;
globalThis.__tops = [];
const pages: History = {
  ...history,
  scrolledToTop: (key) => {
    globalThis.__tops.push(["shown", key.channel]);
    history.scrolledToTop(key);
  },
  leftTop: (key) => {
    globalThis.__tops.push(["left", key.channel]);
    history.leftTop(key);
  },
};
const reveal = createReveal();
globalThis.__reveal = reveal.to;
const files = createFileStore(window.host);
globalThis.__renders = [];
globalThis.__chosen = [];
const measure = (id: string) => void globalThis.__renders.push(id);
const choose = (thread: { channel: Hex; root: string }) => void globalThis.__chosen.push(thread);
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

const root = createRoot(document.getElementById("root") as HTMLElement);
globalThis.showColumn = ({
  channel,
  open,
  light = "connected",
  present,
  bots = [],
  faulted = false,
  paged = false,
}) => {
  if (paged) pages.show(channel);
  root.render(
    <BlockRenders.Provider value={measure}>
      <main style={{ display: "flex", flexDirection: "column", width: 800, height: "100vh" }}>
        <Conversation
          reading={store}
          channel={channel}
          open={open}
          presence={{ light, present, activeBots: new Set(bots) }}
          faulted={faulted}
          files={files}
          onOpenThread={choose}
          pages={paged ? pages : undefined}
          reveal={reveal}
          menus={menus}
        />
      </main>
    </BlockRenders.Provider>,
  );
};
document.documentElement.dataset.ready = "true";
