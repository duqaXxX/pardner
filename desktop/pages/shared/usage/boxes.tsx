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
      {box.signedOut?.map((name) => (
        // The bot's name is its own text: it reaches the page as a child, and the line is the app's.
        <p key={name} className="pd-usage-warning">
          Claude Code is not signed in on <bdi>{name}</bdi>. Run <code>claude</code> and{" "}
          <code>/login</code> on the bot's machine.
        </p>
      ))}
      {box.endsSoon && (
        <p className="pd-usage-warning">
          Claude Code login ends in about {daysWord(box.endsSoon.days)} on{" "}
          <bdi>{box.endsSoon.bot}</bdi>. Run <code>claude</code> and <code>/login</code> on the
          bot's machine.
        </p>
      )}
      {box.ended && (
        <p className="pd-usage-warning">
          Claude Code login may have ended on <bdi>{box.ended.bot}</bdi>. Run <code>claude</code>{" "}
          and <code>/login</code> on the bot's machine.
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
