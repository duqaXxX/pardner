/**
 * The usage boxes, one for an account, on the sidebar's ground: at the sidebar's foot, and later in the menu bar
 * panel. The account and the plan are a bot's text: they reach the page as React children.
 */
import { useEffect, useReducer, useSyncExternalStore } from "react";
import type { DevicesState } from "../../../host-interface.ts";
import { apiBots, windows } from "../reading/derived.ts";
import { daysWord } from "../reading/session-text.ts";
import type { ReadingStore } from "../reading/store.ts";
import { usageBoxes, usageRows } from "../reading/usage-box.ts";
import { Cut } from "../rows/call.tsx";
import { usageBots } from "./bots.ts";
import "./boxes.css";

/** What the owner does about a login that is gone or ends: said in the warning's tooltip, not in the box. */
const SIGN_IN = "Run claude and /login on the bot's machine.";

/** A bot's name inside the app's sentence: isolated, so that its own direction or a comma in it cannot reorder or split the sentence. */
const named = (name: string) => `\u2068${name}\u2069`;

/** How much of a cut account's end stays in view, in Characters: an address's domain, in a sidebar's width. */
const KEPT = 12;

/** Draws again each minute while `ticking`, so that a reset counts down. */
function useMinutes(ticking: boolean): void {
  const [, tick] = useReducer((beat: number) => beat + 1, 0);
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, [ticking]);
}

/** A box for each account of the listed bots, and nothing when none has told its usage. */
export function UsageBoxes({
  store,
  devices,
}: {
  store: ReadingStore;
  /** The device list as the link last told it; none before it is read. */
  devices: DevicesState | undefined;
}) {
  const reading = useSyncExternalStore(store.subscribe, () => store.snapshot().reading);
  const now = Date.now();
  const boxes = usageBoxes(
    usageBots(reading, devices),
    windows(reading.usages),
    apiBots(reading.usages),
    now,
  );
  useMinutes(boxes.length > 0);
  return boxes.map((box, at) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: two bots may have one name, and a box holds no state
    <section key={at} className="pd-usage" aria-label="Usage">
      <div className="pd-usage-account">
        <Cut className="pd-usage-title" text={box.title} keep={KEPT} />
        <bdi className="pd-usage-plan">{box.plan}</bdi>
      </div>
      {box.signedOut !== undefined && box.signedOut.length > 0 && (
        // One short line, as the others: the bots' names are their own text and the tooltip is the app's sentence.
        <p
          className="pd-usage-warning"
          title={`Claude Code is not signed in on ${box.signedOut.map(named).join(", ")}. ${SIGN_IN}`}
        >
          Not signed in
        </p>
      )}
      {box.endsSoon && (
        <p
          className="pd-usage-warning"
          title={`Claude Code login ends in about ${daysWord(box.endsSoon.days)} on ${named(box.endsSoon.bot)}. ${SIGN_IN}`}
        >
          Login ends in about {daysWord(box.endsSoon.days)}
        </p>
      )}
      {box.ended && (
        <p
          className="pd-usage-warning"
          title={`Claude Code login may have ended on ${named(box.ended.bot)}. ${SIGN_IN}`}
        >
          Login may have ended
        </p>
      )}
      {usageRows(box, now).map((row) => (
        <div key={row.label} className="pd-usage-window">
          <div className="pd-usage-line">
            <span className="pd-usage-label">{row.label}</span>
            {row.resets !== undefined && <span className="pd-usage-resets">{row.resets}</span>}
          </div>
          <div
            className="pd-usage-bar"
            role="img"
            aria-label={`${Math.round(row.percent)} percent used`}
          >
            <div className="pd-usage-fill" style={{ width: `${Math.min(row.percent, 100)}%` }} />
          </div>
        </div>
      ))}
    </section>
  ));
}
