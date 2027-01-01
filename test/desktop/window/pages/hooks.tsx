// The probe of the pages' hooks and of their entry (#699): a harness that draws one hook at a time with what the test gives it, a new
// render at each call of `drawHooks`, and the entry's functions as a page calls them. Each hook's `parts`, `most`, `read` and `pick` are
// written inline, as a page writes them, so that they are new at each render. Loaded as a table's window, which may fit, close and
// read the settings.
import { head } from "../../../../src/protocol/items.ts";
import "./problems.ts";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { HostApi, Json, Prefs, Reading } from "../../../../app/host-interface.ts";
import { closesOnEscape, takesEscape, takesKey } from "../../../../app/pages/shared/escape.ts";
import { useWindowFit } from "../../../../app/pages/shared/fit.ts";
import { closeWindow, hostOf } from "../../../../app/pages/shared/host.ts";
import { useNow } from "../../../../app/pages/shared/now.ts";
import { pageRoot } from "../../../../app/pages/shared/page.ts";
import { hearPrefs } from "../../../../app/pages/shared/prefs.ts";
import { useReadOnFocus } from "../../../../app/pages/shared/read-on-focus.ts";
import { fromHex, type Hex } from "../../../../app/pages/shared/reading/ids.ts";
import { startReading } from "../../../../app/pages/shared/reading/store.ts";
import { useReadingValue } from "../../../../app/pages/shared/reading/use-reading.ts";
import { heldValue } from "../../../../app/pages/shared/store.ts";
import { followPrefs } from "../../../../app/pages/shared/theme.ts";
import { useHeld } from "../../../../app/pages/shared/use-held.ts";
import type { MessageView } from "../../../../src/protocol/index.ts";
import { fakeLink } from "../../reading/fake-link.ts";

interface Shown {
  now?: { interval?: number };
  read?: { tag: string };
  fit?: {
    pad: number;
    end: number;
    width?: number;
    most?: number;
    /** A frame that holds no `fitWindow`, as a screen of the phone. */
    bare?: boolean;
  };
  reading?: { channel: Hex };
  kept?: boolean;
}

declare global {
  /** Draws the harness again with `shown`. */
  var drawHooks: (shown: Shown) => void;
  var draws: Record<"now" | "read" | "value" | "kept", number>;
  /** The periods of the intervals that run now. */
  var timers: () => number[];
  /** Moves the clock `ms` ahead. */
  var later: (ms: number) => void;
  /** Runs what the live intervals of `ms` run. */
  var tick: (ms: number) => void;
  /** The reads asked so far, and whether the next ones are refused. */
  var reads: string[];
  var refuseReads: boolean;
  var setAnswer: (answer: string) => void;
  /** The heights asked of the fitted window, and whether it refuses them. */
  var fits: number[];
  var refuseFits: boolean;
  var deliverTo: (channel: string) => void;
  var putKept: (n: number) => void;
  var putSameKept: () => void;
  /** Follows a stand-in host's settings; `refused`, its answer is a refusal; `throws`, what hears them throws. */
  var follow: (how: "answers" | "refused" | "throws") => void;
  var followed: string[];
  var emitPrefs: (appearance: Prefs["appearance"]) => void;
  var rootAgain: () => string;
  var askClose: () => void;
  var takes: (init: KeyboardEventInit, popovers?: string, prevented?: boolean) => boolean[];
  var escapes: number;
}

globalThis.draws = { now: 0, read: 0, value: 0, kept: 0 };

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
let ahead = 0;
const clock = Date.now.bind(Date);
Date.now = () => clock() + ahead;
globalThis.timers = () => [...live.values()].map(({ ms }) => ms);
globalThis.later = (ms) => {
  ahead += ms;
};
globalThis.tick = (ms) =>
  flushSync(() => {
    for (const timer of live.values()) if (timer.ms === ms) timer.run();
  });

function Now({ interval }: { interval: number | undefined }) {
  draws.now++;
  return <p id="now">{useNow(interval)}</p>;
}

globalThis.reads = [];
globalThis.refuseReads = false;
const read = (tag: string): Promise<string> => {
  reads.push(tag);
  return refuseReads
    ? Promise.reject(new Error("refused"))
    : Promise.resolve(`${tag} ${reads.length}`);
};

function Read({ tag }: { tag: string }) {
  draws.read++;
  const [answer, setAnswer] = useReadOnFocus(() => read(tag));
  globalThis.setAnswer = setAnswer;
  return <p id="read">{answer ?? "none"}</p>;
}

globalThis.fits = [];
globalThis.refuseFits = false;
const FITTED: Pick<HostApi, "fitWindow"> = {
  fitWindow: ({ height }) => {
    fits.push(height);
    return refuseFits ? Promise.reject(new Error("no window")) : Promise.resolve(undefined);
  },
};
const BARE: Partial<Pick<HostApi, "fitWindow">> = {};

function Fit({ pad, end, width = 200, most, bare }: NonNullable<Shown["fit"]>) {
  const first = useRef<HTMLDivElement>(null);
  const second = useRef<HTMLDivElement>(null);
  useWindowFit(bare ? BARE : FITTED, [first, second], {
    most: most === undefined ? undefined : () => most,
  });
  return (
    <>
      <div ref={first} id="pad" style={{ height: pad, width }} />
      <div ref={second} style={{ height: end, width }} />
    </>
  );
}

const link = fakeLink();
const store = startReading(link.host, { messages: true });
let position = 0;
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
  link.reading({ is: "delivered", views: [view] as unknown as Json[] } as unknown as Reading);
};

function Value({ channel }: { channel: Hex }) {
  draws.value++;
  const messages = useReadingValue(
    store,
    (reading) => reading.channels.get(channel)?.messages.length ?? 0,
  );
  return <p id="value">{messages}</p>;
}

const kept = heldValue<{ n: number }>({ n: 0 });
globalThis.putKept = (n) => flushSync(() => kept.put({ n }));
globalThis.putSameKept = () => flushSync(() => kept.put(kept.get()));

function Kept() {
  draws.kept++;
  return <p id="kept">{useHeld(kept).n}</p>;
}

function Harness() {
  const [shown, setShown] = useState<Shown>({});
  globalThis.drawHooks = (next) => flushSync(() => setShown(next));
  return (
    <>
      {shown.now && <Now interval={shown.now.interval} />}
      {shown.read && <Read tag={shown.read.tag} />}
      {shown.fit && <Fit {...shown.fit} />}
      {shown.reading && <Value channel={shown.reading.channel} />}
      {shown.kept && <Kept />}
    </>
  );
}

globalThis.followed = [];
globalThis.follow = (how) => {
  let hears: (prefs: Prefs) => void = () => {};
  const answer = { appearance: "Light" } as Prefs;
  hearPrefs(
    {
      onPrefs: (listener) => {
        followed.push("listens");
        hears = listener;
        return () => {};
      },
      prefs: () => {
        followed.push("asks");
        return how === "refused"
          ? Promise.reject(new Error("no settings"))
          : Promise.resolve(answer);
      },
    },
    (prefs) => {
      followed.push(prefs.appearance);
      if (how === "throws") throw new Error("the listener failed");
    },
  );
  globalThis.emitPrefs = (appearance) => hears({ ...answer, appearance });
};

// The entry as a page's is: its kind's host, its settings followed by the default, then its root taken and drawn into.
const host = hostOf<"table">();
followPrefs(host);
pageRoot().render(<Harness />);

globalThis.rootAgain = () => {
  const root = document.getElementById("root") as HTMLElement;
  root.id = "gone";
  try {
    pageRoot();
    return "no error";
  } catch (error) {
    return String(error);
  } finally {
    root.id = "root";
  }
};
globalThis.askClose = () => closeWindow(host);

globalThis.takes = (init, popovers, prevented) => {
  const event = new KeyboardEvent("keydown", { cancelable: true, ...init });
  if (prevented) event.preventDefault();
  return [takesKey(event, popovers), takesEscape(event, popovers)];
};
globalThis.escapes = 0;
closesOnEscape(() => escapes++);

type SettingsHost = typeof import("../../../../app/pages/settings/host.ts").host;
type FormHost = typeof import("../../../../app/pages/form/host.ts").host;

/** What must not compile (#696): `tsc` fails on a line here that it takes. Never run. */
export function refused(settings: SettingsHost, form: FormHost) {
  // @ts-expect-error the strip of tabs may not close its window
  closeWindow(hostOf<"thread-frame">());
  // @ts-expect-error with no kind named, the host holds no method
  closeWindow(hostOf());
  // @ts-expect-error Settings may not ask what the form's window alone may
  settings.setupStep({ step: "done" });
  // @ts-expect-error nor the form's window what Settings alone may
  form.actVersions({ is: "update-app" });
}
