// The test entry of the composer's card (`composer/view/`): the card, the rows on their way and the thread's Stop, on a real reading store
// and the fake host, under the frame's own column. `showCard` mounts a place; the field's part is a plain placeholder that writes into the
// host element the card gives it, counts its mounts and disposals in `__field` and records the calls the card makes of it in `__tools`.
// `__edit` plays what the field does, a change of the text. With `panel`, `showCard` mounts a panel's foot in the card's place, over a
// stand-in for the panel's list: a checkbox for each item, ticked through `useTicks`.
import "./problems.ts";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import type {
  ChannelsState,
  DevicesState,
  TickedItem,
} from "../../../../desktop/host-interface.ts";
import { inFrame } from "../../../../desktop/pages/composer/view/animation-frame.ts";
import { Composer } from "../../../../desktop/pages/composer/view/card.tsx";
import { createComposers } from "../../../../desktop/pages/composer/view/composers.ts";
import type { FieldPart } from "../../../../desktop/pages/composer/view/field-part.ts";
import {
  PanelComposer,
  useTicks,
} from "../../../../desktop/pages/composer/view/panel-composer.tsx";
import { PendingRows } from "../../../../desktop/pages/composer/view/pending.tsx";
import { StopButton } from "../../../../desktop/pages/composer/view/stop-button.tsx";
import { webField } from "../../../../desktop/pages/composer/view/web-field.ts";
import { startReading } from "../../../../desktop/pages/shared/reading/store.ts";

interface Shown {
  channel: string;
  thread?: string;
  expand?: boolean;
  /** The real field, mounted by the registry (`composers.part`), in place of the placeholder that records its calls. */
  real?: boolean;
  /** The width of the column, in px. */
  width?: number;
  /** A panel's foot: its bot, its list's folder, and the items of its list. */
  panel?: { bot: string; folder?: string; items: TickedItem[] };
}

declare global {
  var showCard: (shown: Shown | undefined) => void;
  var __field: { mounted: number; disposed: number; host: HTMLElement | undefined };
  var __edit: (text: string, label?: string) => void;
  var __tools: string[];
  /** How many arguments each tool's handler was called with: a handler is called with none. */
  var __toolArgs: number[];
  var __commands: string[];
  var __controller: () => unknown;
}

const store = startReading(window.host, { messages: true, pages: false });
// The link's state: a new object at each change, which is what `useSyncExternalStore` needs of `get`.
let state: { devices?: DevicesState; channels?: ChannelsState } = {};
const heard = new Set<() => void>();
const put = (change: typeof state) => {
  state = { ...state, ...change };
  for (const listener of [...heard]) listener();
};
window.host.onDevices((devices) => put({ devices }));
window.host.onChannels((channels) => put({ channels }));
const link = {
  get: () => state,
  subscribe: (listener: () => void) => {
    heard.add(listener);
    return () => void heard.delete(listener);
  },
};
const composers = createComposers({
  host: window.host,
  frame: inFrame,
  field: webField,
  world: () => ({
    reading: store.snapshot().reading,
    devices: state.devices,
    channels: state.channels,
  }),
  changes: (listener) => {
    const off = store.subscribe(listener);
    heard.add(listener);
    return () => {
      off();
      heard.delete(listener);
    };
  },
});
const stores = { reading: store, link };

globalThis.__field = { mounted: 0, disposed: 0, host: undefined };
globalThis.__tools = [];
globalThis.__toolArgs = [];
// Records a tool of the field's part, and how it was called.
const tool =
  (name: string) =>
  (...args: unknown[]) => {
    globalThis.__tools.push(name);
    globalThis.__toolArgs.push(args.length);
  };
globalThis.__commands = [];
// One object for every read: `useSyncExternalStore` takes a `get` that returns a new one each time for a change and renders without end.
const STILL = { active: [], composing: false, reading: false };
const part: FieldPart = {
  mount(element) {
    const host = element as HTMLElement;
    globalThis.__field.mounted++;
    globalThis.__field.host = host;
    const field = document.createElement("div");
    field.className = "test-field";
    field.textContent = "field";
    // The field takes focus as the real one does: the card gives it back after a notice is closed.
    field.tabIndex = 0;
    host.append(field);
    return () => {
      globalThis.__field.disposed++;
      field.remove();
    };
  },
  subscribe: () => () => {},
  get: () => STILL,
  tool: () => true,
  focus() {},
  attach: tool("attach"),
  mention: tool("mention"),
};

const root = createRoot(document.getElementById("root") as HTMLElement);
let current: Shown | undefined;
globalThis.__edit = (text, label) =>
  composers
    .of({ channel: current?.channel as string, ...(current?.thread && { thread: current.thread }) })
    .edit({ read: () => ({ text, markers: [], ...(label && { label }) }), empty: text === "" });
globalThis.__controller = () =>
  composers
    .of({ channel: current?.channel as string, ...(current?.thread && { thread: current.thread }) })
    .get();

/** What `PlaceComposer` does once mounted: the place's first read (`composers.of` starts nothing). */
function Load({ controller }: { controller: ReturnType<typeof composers.of> }) {
  useEffect(() => void controller.load(), [controller]);
  return null;
}

/** The foot of a panel and a stand-in for its list, with the pick the panel keeps. */
function Panel({ channel, bot, folder, items }: { channel: string } & NonNullable<Shown["panel"]>) {
  const [target, onTarget] = useState<string>();
  const pick = { composers, stores, channel, bot, folder, target };
  const { ticked, tick } = useTicks(pick);
  return (
    <>
      <div style={{ flex: 1, padding: "0 20px" }}>
        {items.map((item) => (
          <input
            key={JSON.stringify(item)}
            type="checkbox"
            className="test-tick"
            checked={ticked(item)}
            onChange={(event) => tick(item, event.target.checked)}
          />
        ))}
      </div>
      <PanelComposer {...pick} onTarget={onTarget} />
    </>
  );
}

function render(): void {
  const shown = current;
  if (!shown) {
    root.render(null);
    return;
  }
  const place = { channel: shown.channel, ...(shown.thread && { thread: shown.thread }) };
  const controller = composers.of(place);
  if (shown.panel) {
    root.render(
      <main
        style={{
          width: shown.width ?? 420,
          height: 520,
          display: "flex",
          flexDirection: "column",
          background: "var(--color-panel)",
        }}
      >
        <Panel channel={shown.channel} {...shown.panel} />
      </main>,
    );
    return;
  }
  root.render(
    <main
      style={{
        width: shown.width ?? 760,
        height: 520,
        display: "flex",
        flexDirection: "column",
        background: "var(--color-panel)",
      }}
    >
      <Load controller={controller} />
      <div style={{ flex: 1, padding: "0 20px" }}>
        <PendingRows controller={controller} stores={stores} thread={shown.thread !== undefined} />
        {shown.thread && (
          <StopButton
            stop={composers.stop}
            channel={shown.channel}
            thread={shown.thread}
            className="pd-activity-stop"
          >
            Stop
          </StopButton>
        )}
      </div>
      <Composer
        controller={controller}
        stores={stores}
        field={shown.real ? composers.part(place) : part}
        {...(shown.expand && { expand: tool("expand") })}
      />
    </main>,
  );
}

globalThis.showCard = (shown) => {
  current = shown;
  flushSync(render);
};
document.documentElement.dataset.ready = "true";
