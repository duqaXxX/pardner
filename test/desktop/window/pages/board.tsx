// The test entry of the sessions board's rows (`requests/board/row.tsx`): every visible row of a real reading store over the fake host, in a
// column `width` wide as the board's list is (every channel held whole), with the answer store the thread's cards use. The test says the time the board is read at,
// whether the row is compact (the panel open) and which place is selected; it keeps the `__boardOpened`, `__boardChannels` and `__boardKeys` the rows told.
import "./problems.ts";
import { useMemo, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { DevicesState } from "../../../../desktop/host-interface.ts";
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import { inFrame } from "../../../../desktop/pages/composer/view/animation-frame.ts";
import { createComposers } from "../../../../desktop/pages/composer/view/composers.ts";
import { buildBoard, visible } from "../../../../desktop/pages/requests/board/board.ts";
import { useHold } from "../../../../desktop/pages/requests/board/hold.ts";
import { SessionRow } from "../../../../desktop/pages/requests/board/row.tsx";
import { createAnswers } from "../../../../desktop/pages/requests/cards/store.ts";
import { activeBotsOf } from "../../../../desktop/pages/shared/presence.ts";
import { channelName, senderName } from "../../../../desktop/pages/shared/reading/naming.ts";
import { startReading } from "../../../../desktop/pages/shared/reading/store.ts";

declare global {
  var showBoardRows: (given: {
    now: number;
    width: number;
    compact: boolean;
    selected?: string;
    /** The link says no bot is present. */
    away?: boolean;
  }) => void;
  var __boardOpened: string[];
  var __boardChannels: string[];
  var __boardKeys: number;
}

const store = startReading(window.host, { messages: true, pages: false });
// The link's devices, which a card's buttons wait for.
let devices: DevicesState | undefined;
const heard = new Set<() => void>();
window.host.onDevices((list) => {
  devices = list;
  for (const listener of heard) listener();
});
const answers = createAnswers({
  host: window.host,
  reading: store,
  link: {
    get: () => ({ devices }),
    subscribe: (listener) => {
      heard.add(listener);
      return () => void heard.delete(listener);
    },
  },
});
// What a row's Stop is judged from: the reading and the device list.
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
globalThis.__boardOpened = [];
globalThis.__boardChannels = [];
globalThis.__boardKeys = 0;

function Rows({
  now,
  width,
  compact,
  selected,
  away,
}: Parameters<typeof globalThis.showBoardRows>[0]) {
  const { reading, history } = useSyncExternalStore(store.subscribe, store.snapshot);
  // No page is asked for here: every channel is held whole, so that its ended sessions are drawn.
  const board = useMemo(
    () =>
      buildBoard({
        reading,
        history: { ...history, done: new Set(reading.channels.keys()) },
        now,
        ...(away && {
          presence: { light: "connected", present: [], activeBots: activeBotsOf(devices) },
        }),
      }),
    [reading, history, now, away],
  );
  const held = useHold(board.waiting);
  return (
    <main style={{ width, padding: 12 }}>
      {visible(board, true).map((row) => (
        <SessionRow
          key={row.place}
          row={row}
          compact={compact}
          selected={selected === row.place}
          look={{
            channel: channelName(row.channel, reading),
            bot: senderName(row.bot, reading),
            path: [],
          }}
          answers={answers}
          stop={composers.stop}
          onOpen={() => void globalThis.__boardOpened.push(row.title)}
          onChannel={() => void globalThis.__boardChannels.push(row.title)}
          onKeys={() => void globalThis.__boardKeys++}
          held={held}
        />
      ))}
    </main>
  );
}

const root = createRoot(document.getElementById("root") as HTMLElement);
const render = (given: Parameters<typeof globalThis.showBoardRows>[0]) =>
  root.render(<Rows {...given} />);
globalThis.showBoardRows = render;
document.documentElement.dataset.ready = "true";
