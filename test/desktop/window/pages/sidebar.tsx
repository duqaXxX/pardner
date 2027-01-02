// The sidebar's test page: the component over a source of its own and the fake host, with what a shell would hold (the folds, the chosen
// channel, the link's states) as the page's state. A test describes the data and the props as plain values (`side.data`, `side.props`),
// and reads what the sidebar asked of its owner in `side.log`. A part of the source's snapshot is replaced only when the test gives it,
// as a source keeps what did not change.
import "./problems.ts";
import { useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import type { HostApi } from "../../../../app/host-interface.ts";
import type {
  SidebarChannel,
  SidebarSnapshot,
  SidebarSource,
} from "../../../../app/pages/shared/reading/sidebar-types.ts";
import { EmptyWindow } from "../../../../app/pages/sidebar/empty.tsx";
import { Sidebar, type SidebarProps } from "../../../../app/pages/sidebar/sidebar.tsx";
import type { Data, Shell } from "./sidebar-data.ts";

declare global {
  var host: HostApi;
  var side: {
    data(patch: Data): void;
    /** A delivery that changes no channel, no count, no name and no section: a new snapshot over the same parts. */
    nothing(): void;
    props(patch: Shell): void;
    /** Keeps back the answers of the calls of `method` made from now on, as a menu left open or an act in flight, until `release`. */
    hold(method: "arrange" | "popMenu"): void;
    release(method: "arrange" | "popMenu"): void;
    log: string[];
  };
}

let snapshot: SidebarSnapshot = {
  channels: [],
  erased: new Set(),
  startEnded: true,
  names: { channels: new Map(), persons: new Map(), personIcons: new Map(), devices: new Map() },
  arrangement: { askBeside: true, current: true, behind: false },
  generation: 0,
};
const listeners = new Set<() => void>();
const publish = (next: SidebarSnapshot) => {
  snapshot = next;
  flushSync(() => {
    for (const listener of [...listeners]) listener();
  });
};
const source: SidebarSource = {
  get: () => snapshot,
  subscribe(listener) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

function channelsOf(next: [string, number][]): readonly SidebarChannel[] {
  const old = new Map(snapshot.channels.map((entry) => [entry.id, entry]));
  return [...next]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, waiting]) => {
      const kept = old.get(id);
      return kept?.waiting === waiting ? kept : { id, waiting };
    });
}

function take(patch: Data) {
  let { channels, names, arrangement, personName, personIcon } = snapshot;
  if (patch.channels) channels = channelsOf(patch.channels);
  if (patch.names) names = { ...names, channels: new Map(patch.names) };
  const sections = patch.sections ?? arrangement.sections;
  const flags = {
    askBeside: arrangement.askBeside,
    current: patch.current ?? arrangement.current,
    behind: patch.behind ?? arrangement.behind,
  };
  if (patch.sections || "current" in patch || "behind" in patch)
    arrangement = { ...flags, ...(sections && { sections }) };
  if ("personName" in patch) personName = patch.personName;
  if ("personIcon" in patch) personIcon = patch.personIcon && new Uint8Array(patch.personIcon);
  const { personName: _name, personIcon: _icon, ...rest } = snapshot;
  publish({
    ...rest,
    channels,
    names,
    arrangement,
    ...(personName !== undefined && { personName }),
    ...(personIcon !== undefined && { personIcon }),
  });
}

let setShell: (change: (now: Shell) => Shell) => void;

const holds = new Map<string, { wait: Promise<void>; open(): void }>();
/** The answer, once a hold in place at the call is released. */
async function held<T>(method: string, answer: Promise<T>): Promise<T> {
  const hold = holds.get(method);
  const value = await answer;
  await hold?.wait;
  return value;
}

// The fake host, which the log also tells of each act asked: so that a test sees it in order with what the owner is asked.
const logged: SidebarProps["host"] = {
  openWindow: (argument) => window.host.openWindow(argument),
  acknowledgeUndelivered: (argument) => window.host.acknowledgeUndelivered(argument),
  popMenu: (argument) => held("popMenu", window.host.popMenu(argument)),
  switchPerson: (argument) => window.host.switchPerson(argument),
  addPerson: () => window.host.addPerson(),
  removePerson: (argument) => window.host.removePerson(argument),
  arrange: (argument) => {
    globalThis.side.log.push(`arrange:${argument.act.is}`);
    return held("arrange", window.host.arrange(argument));
  },
};

function Page() {
  const [shell, set] = useState<Shell>({
    ready: true,
    light: "connected",
    folded: [],
    width: 248,
    mounted: true,
  });
  setShell = set;
  useSyncExternalStore(source.subscribe, source.get);
  const say = (line: string) => globalThis.side.log.push(line);
  const { width, board, foot, mounted, folded = [], open: given, unread, ...rest } = shell;
  const sections = (source.get().arrangement.sections ?? []).map((section) => section.id);
  return (
    <div style={{ display: "flex", height: "100vh" }}>
      <div id="frame" style={{ width, height: "100%", flex: "none" }}>
        {mounted && (
          <Sidebar
            persons={[]}
            {...(rest as Pick<SidebarProps, "ready" | "light">)}
            source={source}
            {...(unread && { unread: new Set(unread) })}
            host={logged}
            open={given ?? sections.filter((id) => !folded.includes(id))}
            onOpen={(next) => {
              if (given) return set((now) => ({ ...now, open: next }));
              const closed = sections.filter((id) => !next.includes(id)).sort();
              say(`fold:${closed.join(",")}`);
              set((now) => ({ ...now, folded: closed }));
            }}
            onChoose={(channel) => {
              say(`choose:${channel}`);
              set((now) => ({ ...now, chosen: channel }));
            }}
            onDelete={(channel) => say(`delete:${channel}`)}
            {...(board !== undefined && {
              board: board && (
                <button type="button" id="board" data-nav="board">
                  Sessions
                </button>
              ),
            })}
            {...(foot && { foot: <p id="usage">usage</p> })}
          />
        )}
      </div>
      <main id="beside" style={{ flex: 1 }}>
        <EmptyWindow ready={shell.ready ?? true} hasBot={false} creating={false} />
        <p id="elsewhere">The conversation</p>
      </main>
    </div>
  );
}

globalThis.side = {
  data: take,
  nothing: () => publish({ ...snapshot }),
  props: (patch) => flushSync(() => setShell((now) => ({ ...now, ...patch }))),
  hold(method) {
    let open = () => {};
    const wait = new Promise<void>((resolve) => {
      open = resolve;
    });
    holds.set(method, { wait, open });
  },
  release(method) {
    holds.get(method)?.open();
    holds.delete(method);
  },
  log: [],
};
flushSync(() => createRoot(document.getElementById("root") as HTMLElement).render(<Page />));
document.documentElement.dataset.ready = "true";
