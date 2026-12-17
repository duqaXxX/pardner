// The test entry of the thread's head and foot (`thread/head.tsx`, `thread/activity.tsx`) and of the usage boxes (`shared/usage/`): the
// real frame, with its own Escape listener, holding them on a real reading store over the fake host, the note's outbox from `link:channels`. `showParts` mounts them; each menu
// popped waits in `__menus` until the test answers it; `__parts` keeps what they asked of their owner; `__intervals` gives the delays of
// the intervals that run, `__tick` runs those of one delay and `__later` moves the clock on. The boxes have no refresh button until
// `__refresh` says what one shows and which usages were answered; `__parts.asked` keeps the bots of each box clicked. Built with React's profiling build, so that
// `Profiler` reports into `__renders`; for the tests only, the app's `main` does not import it.
import "./problems.ts";
import { Profiler } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/profiling";
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import type {
  ChannelsState,
  DevicesState,
  Events,
  HostApi,
  MenuItem,
} from "../../../../desktop/host-interface.ts";
import { inFrame } from "../../../../desktop/pages/composer/view/animation-frame.ts";
import { createComposers } from "../../../../desktop/pages/composer/view/composers.ts";
import { Frame } from "../../../../desktop/pages/frame.tsx";
import type { Ask } from "../../../../desktop/pages/shared/deletion/ask.ts";
import { personDevices } from "../../../../desktop/pages/shared/deletion/offer.ts";
import { activeBotsOf } from "../../../../desktop/pages/shared/presence.ts";
import type { Hex } from "../../../../desktop/pages/shared/reading/ids.ts";
import type { SessionUsage } from "../../../../desktop/pages/shared/reading/session-text.ts";
import { startReading } from "../../../../desktop/pages/shared/reading/store.ts";
import { UsageBoxes } from "../../../../desktop/pages/shared/usage/boxes.tsx";
import type { RefreshIcon, UsageRefresh } from "../../../../desktop/pages/shared/usage/refresh.ts";
import { ThreadActivity } from "../../../../desktop/pages/thread/activity.tsx";
import { ThreadHead } from "../../../../desktop/pages/thread/head.tsx";

/** What `showParts` mounts: the thread the panel shows, and the width of the sidebar. */
export interface Shown {
  channel: Hex;
  thread: string;
  sidebar?: number;
  panel?: number;
}

declare global {
  var showParts: (shown: Shown | undefined) => void;
  var __menus: { items: MenuItem[]; answer(choice: string | null): void }[];
  var __parts: {
    deletions: Ask[];
    tasks: string[];
    asked: string[][];
    closed: number;
    escaped: number;
  };
  var __refresh: (icon: RefreshIcon, answered?: readonly [Hex, SessionUsage][]) => void;
  var __renders: string[];
  var __intervals: () => number[];
  var __tick: (ms: number) => void;
  var __later: (ms: number) => void;
  interface Window {
    host: HostApi;
  }
}

const live = new Map<number, { ms: number; run: () => void }>();
const set = window.setInterval.bind(window);
const clear = window.clearInterval.bind(window);
window.setInterval = ((run: () => void, ms: number) => {
  const id = set(run, ms);
  live.set(id, { ms, run });
  return id;
}) as typeof window.setInterval;
window.clearInterval = ((id: number) => {
  live.delete(id);
  clear(id);
}) as typeof window.clearInterval;
globalThis.__intervals = () => [...live.values()].map(({ ms }) => ms);
globalThis.__tick = (ms) =>
  flushSync(() => {
    for (const timer of live.values()) if (timer.ms === ms) timer.run();
  });
let ahead = 0;
const clock = Date.now.bind(Date);
Date.now = () => clock() + ahead;
globalThis.__later = (ms) => {
  ahead += ms;
};

globalThis.__menus = [];
globalThis.__parts = { deletions: [], tasks: [], asked: [], closed: 0, escaped: 0 };
globalThis.__renders = [];

const store = startReading(window.host, { messages: true, pages: false });
let devices: DevicesState | undefined;
// Who is there, as the link tells it.
let light: Events["link:light"] = "reconnecting";
let present: Events["link:present"] | undefined;
// What Stop is judged from: the reading and the device list.
const heard = new Set<() => void>();
const composers = createComposers({
  host: window.host,
  frame: inFrame,
  world: () => ({ reading: store.snapshot().reading, devices }),
  changes: (listener) => {
    const off = store.subscribe(listener);
    heard.add(listener);
    return () => {
      off();
      heard.delete(listener);
    };
  },
});
const menus = {
  host: {
    popMenu: ({ items }: { items: MenuItem[] }) =>
      new Promise<string | null>((answer) => void globalThis.__menus.push({ items, answer })),
  },
  devices: () => (devices ? personDevices(devices) : new Set<Hex>()),
  onDelete: (ask: Ask) => void globalThis.__parts.deletions.push(ask),
};

// The note's outbox: what `link:channels` last said.
let channels: ChannelsState | undefined;
const linkHeard = new Set<() => void>();
window.host.onChannels((told) => {
  channels = told;
  for (const listener of [...linkHeard]) listener();
});
const notes = {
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
let current: Shown | undefined;
const measure = (id: string) => void globalThis.__renders.push(id);
// The usage boxes left open, held as the shell's layout holds them.
let open: readonly Hex[] = [];
const folds = {
  get open() {
    return open;
  },
  onToggle(bots: readonly Hex[], to: boolean) {
    const rest = open.filter((bot) => !bots.includes(bot));
    open = to ? [...rest, ...bots] : rest;
    flushSync(render);
  },
};

// The refresh buttons' owner, played by the test.
let refresh: UsageRefresh | undefined;
let icon: RefreshIcon = { spinning: false, able: true, title: "" };
let answered: readonly [Hex, SessionUsage][] = [];
let snapshot = {};
const refreshing = new Set<() => void>();
globalThis.__refresh = (next, usages = []) => {
  icon = next;
  answered = usages;
  snapshot = {};
  if (refresh) return flushSync(() => refreshing.forEach((listener) => void listener()));
  refresh = {
    subscribe(listener) {
      refreshing.add(listener);
      return () => void refreshing.delete(listener);
    },
    snapshot: () => snapshot,
    icon: () => icon,
    ask: (bots) => void globalThis.__parts.asked.push([...bots]),
    usages: (told) => new Map([...told, ...answered]),
  };
  flushSync(render);
};

function render(): void {
  const shown = current;
  root.render(
    <Frame
      columns={{
        ...(shown?.sidebar !== undefined && { sidebar: shown.sidebar }),
        ...(shown?.panel !== undefined && { panel: shown.panel }),
      }}
      onSize={() => {}}
      onSized={() => {}}
      onClosePanel={() => {
        globalThis.__parts.escaped++;
      }}
      sidebar={
        <div
          id="usage"
          data-ground="side"
          style={{ display: "flex", flexDirection: "column", gap: 12, padding: "0 12px" }}
        >
          <UsageBoxes store={store} devices={devices} folds={folds} {...(refresh && { refresh })} />
        </div>
      }
      panel={
        shown && (
          // As the thread's column will be: the activity row at its foot.
          <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
            <Profiler id="head" onRender={measure}>
              <ThreadHead
                store={store}
                channel={shown.channel}
                thread={shown.thread}
                menus={menus}
                notes={notes}
                onClose={() => {
                  globalThis.__parts.closed++;
                }}
              />
            </Profiler>
            <div style={{ flex: 1 }} />
            <Profiler id="activity" onRender={measure}>
              <ThreadActivity
                store={store}
                channel={shown.channel}
                thread={shown.thread}
                presence={{ light, present, activeBots: activeBotsOf(devices) }}
                stop={composers.stop}
                onTask={(line) => void globalThis.__parts.tasks.push(line.ref.name)}
              />
            </Profiler>
          </div>
        )
      }
    />,
  );
}

window.host.onDevices((list) => {
  devices = list;
  for (const listener of [...heard]) listener();
  render();
});
window.host.onLight((told) => {
  light = told;
  render();
});
window.host.onPresent((told) => {
  present = told;
  render();
});
globalThis.showParts = (shown) => {
  current = shown;
  flushSync(render);
};
document.documentElement.dataset.ready = "true";
