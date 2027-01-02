// The probe of `useReading` (plan 2.5): over a real store told link events in the page, one component with a composite selector that closes
// over a prop and counts its renders (React's `Profiler` reports nothing in a production build), and one with a selector declared outside it,
// which keeps what each render was given.
import { head } from "../../../../src/protocol/items.ts";
import "./problems.ts";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { Json, Reading } from "../../../../app/host-interface.ts";
import { fromHex, type Hex } from "../../../../app/pages/shared/reading/ids.ts";
import { type ReadingSnapshot, startReading } from "../../../../app/pages/shared/reading/store.ts";
import { useReading } from "../../../../app/pages/shared/reading/use-reading.ts";
import type { MessageView } from "../../../../src/protocol/index.ts";
import { fakeLink } from "../../reading/fake-link.ts";

declare global {
  /** Names `channel` as a `names` effect would. */
  var nameChannel: (channel: string, name: string) => void;
  /** One message of `channel`, delivered. */
  var deliverTo: (channel: string) => void;
  /** Events the store takes and that change nothing. */
  var tellNothing: () => void;
  /** A bot's usage: a new snapshot with nothing of what the first component reads. */
  var tellElsewhere: () => void;
  var showChannel: (channel: string) => void;
  var shownRenders: () => number;
  var renderKept: () => void;
  /** How many times the second component rendered, and how many different objects it was given. */
  var keptGiven: () => { renders: number; objects: number };
}

const link = fakeLink();
const store = startReading(link.host, { messages: true });
const tell = (is: Reading["is"], rest: Record<string, unknown>) =>
  link.reading({ is, ...rest } as unknown as Reading);

let count = 0;
function Shown({ channel }: { channel: Hex }) {
  const read = useReading(store, (s) => ({
    name: s.reading.names.channels.get(channel) ?? "none",
    messages: s.reading.channels.get(channel)?.messages.length ?? 0,
  }));
  count++;
  return (
    <p id="shown">
      {read.name} {read.messages}
    </p>
  );
}

/** The channel on screen, which changes with no event of the store. */
function Screen() {
  const [channel, setChannel] = useState<Hex>("01".repeat(32));
  globalThis.showChannel = setChannel;
  return <Shown channel={channel} />;
}

const objects: unknown[] = [];
const names = (s: ReadingSnapshot) => ({ names: s.reading.names });
function Kept() {
  const [turn, setTurn] = useState(0);
  globalThis.renderKept = () => setTurn((n) => n + 1);
  objects.push(useReading(store, names));
  return <p id="turn">{turn}</p>;
}

let position = 0;
globalThis.nameChannel = (channel, name) =>
  tell("names", { value: { names: [{ row: "channel-name", target: fromHex(channel), name }] } });
globalThis.deliverTo = (channel) => {
  position++;
  const view = {
    do: "message",
    position,
    channel: fromHex(channel),
    sender: new Uint8Array(32).fill(2),
    name: new Uint8Array(16).fill(position),
    epoch: new Uint8Array(32).fill(9),
    time: 1_700_000_000_000,
    ...head("text"),
    blobs: [],
    again: false,
    text: JSON.stringify({ markdown: "hello" }),
  } satisfies MessageView;
  tell("delivered", { views: [view] as unknown as Json[] });
};
globalThis.tellNothing = () => {
  tell("delivered", { views: [] });
  tell("names", { value: { names: [] } });
};
globalThis.tellElsewhere = () =>
  tell("usage", { value: { bot: new Uint8Array(32).fill(9), usage: { at: 1, cost: 1 } } });
globalThis.shownRenders = () => count;
globalThis.keptGiven = () => ({ renders: objects.length, objects: new Set(objects).size });

createRoot(document.getElementById("root") as HTMLElement).render(
  <>
    <Screen />
    <Kept />
  </>,
);
document.documentElement.dataset.ready = "true";
