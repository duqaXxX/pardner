// The test entry of the composer's card (`composer/view/`): the card, the rows on their way and the thread's Stop, on a real reading store
// and the fake host, under the frame's own column. `showCard` mounts a place; the field's part is a plain placeholder that writes into the
// host element the card gives it, counts its mounts and disposals in `__field` and records the calls the card makes of it in `__tools`.
// `__edit` plays what the field does, a change of the text. With `panel`, `showCard` mounts a panel's foot in the card's place, over a
// stand-in for the panel's list: a checkbox for each item, ticked through `useTicks`.
import "./problems.ts";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import type {
  ChannelsState,
  DevicesState,
  HostApi,
  TickedItem,
} from "../../../../app/host-interface.ts";
import { inFrame } from "../../../../app/pages/composer/view/animation-frame.ts";
import { Composer } from "../../../../app/pages/composer/view/card.tsx";
import { createComposers } from "../../../../app/pages/composer/view/composers.ts";
import type { FieldPart } from "../../../../app/pages/composer/view/field-part.ts";
import { PanelComposer, useTicks } from "../../../../app/pages/composer/view/panel-composer.tsx";
import { PendingRows } from "../../../../app/pages/composer/view/pending.tsx";
import { StopButton } from "../../../../app/pages/composer/view/stop-button.tsx";
import { webField } from "../../../../app/pages/composer/view/web-field.ts";
import { TextHost, withTables } from "../../../../app/pages/shared/markdown/host.ts";
import { startReading } from "../../../../app/pages/shared/reading/store.ts";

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
  /** While true a `host.attach` waits for `__releaseAttach`: a file on its way to the store, as a slow main process holds it. */
  var __holdAttach: boolean;
  var __releaseAttach: () => void;
}

const store = startReading(window.host, { messages: true });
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
globalThis.__holdAttach = false;
const waiting: (() => void)[] = [];
globalThis.__releaseAttach = () => {
  // A call not made yet goes through too: a tile is drawn before its picture is handed over.
  globalThis.__holdAttach = false;
  for (const release of waiting.splice(0)) release();
};
const host: HostApi = {
  ...window.host,
  attach: async (argument) => {
    if (globalThis.__holdAttach) await new Promise<void>((release) => waiting.push(release));
    return window.host.attach(argument);
  },
};
const composers = createComposers({
  host,
  // A panel's `Send to` moves the draft, as in the main window.
  move: host.moveDraft,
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
const STILL = { active: [], composing: false, reading: false, adding: [] };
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
    // The real part tells the controller where the caret is after each change of its state (its `sync`): without a caret the mention tool is off.
    const controller = here();
    const report = () => controller.caret({ block: 0, line: "", offset: 0 });
    const stop = controller.subscribe(report);
    report();
    return () => {
      stop();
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
  thumbnail: () => undefined,
};

const root = createRoot(document.getElementById("root") as HTMLElement);
const texts = withTables(window.host);
let current: Shown | undefined;
const here = () =>
  composers.of({
    channel: current?.channel as string,
    ...(current?.thread && { thread: current.thread }),
  });
globalThis.__edit = (text, label) =>
  here().edit({
    read: () => ({ text, first: text, caret: null, ...(label && { label }) }),
  });
globalThis.__controller = () => here().get();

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
      <TextHost value={texts}>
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
        </main>
      </TextHost>,
    );
    return;
  }
  root.render(
    <TextHost value={texts}>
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
          <PendingRows
            controller={controller}
            stores={stores}
            thread={shown.thread !== undefined}
          />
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
      </main>
    </TextHost>,
  );
}

globalThis.showCard = (shown) => {
  current = shown;
  flushSync(render);
};
document.documentElement.dataset.ready = "true";
