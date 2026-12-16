/**
 * The usage boxes, one for an account, on the sidebar's ground: at the sidebar's foot, where each opens and closes,
 * and in the menu bar panel, where they are always open. The account and the plan are a bot's text: they reach the
 * page as React children.
 */
import { useEffect, useReducer, useSyncExternalStore } from "react";
import type { DevicesState } from "../../../host-interface.ts";
import { apiBots, windows } from "../reading/derived.ts";
import type { Hex } from "../reading/ids.ts";
import { daysWord } from "../reading/session-text.ts";
import type { ReadingStore } from "../reading/store.ts";
import { type UsageBox, type UsageRow, usageBoxes, usageRows } from "../reading/usage-box.ts";
import { Cut } from "../rows/call.tsx";
import { usageBots } from "./bots.ts";
import type { UsageRefresh } from "./refresh.ts";
import "./boxes.css";

/** What the owner does about a login that is gone or ends: said in the warning's tooltip, not in the box. */
const SIGN_IN = "Run claude and /login on the bot's machine.";

/** A bot's name inside the app's sentence: isolated, so that its own direction or a comma in it cannot reorder or split the sentence. */
const named = (name: string) => `\u2068${name}\u2069`;

/** How much of a cut account's end stays in view, in Characters: an address's domain, in a sidebar's width. */
const KEPT = 12;

/** Which boxes stand open, held by the owner of the boxes: a box is open while one of its bots is named. */
export interface UsageFolds {
  readonly open: readonly string[];
  onToggle(bots: readonly Hex[], open: boolean): void;
}

/** A closed box's windows: a ring filled to the share and the short words, with the reset in their tooltip. */
const Donuts = ({ rows }: { rows: readonly UsageRow[] }) => (
  <div className="pd-usage-donuts">
    {rows.map((row) => (
      <span key={row.label} className="pd-usage-donut" title={row.resets}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle className="pd-usage-track" cx="8" cy="8" r="6" />
          {/* From twelve o'clock, on a ring 100 long whatever its radius. */}
          <circle
            className="pd-usage-arc"
            cx="8"
            cy="8"
            r="6"
            pathLength={100}
            strokeDasharray={`${Math.min(row.percent, 100)} 100`}
            transform="rotate(-90 8 8)"
          />
        </svg>
        <span className="pd-usage-short">{row.short}</span>
      </span>
    ))}
  </div>
);

/** The button that asks the box's bots for their usage. One that can ask nothing stays focusable, for its tooltip says why. */
const Refresh = ({ box, refresh }: { box: UsageBox; refresh: UsageRefresh }) => {
  const { spinning, able, title } = refresh.icon(box.bots);
  return (
    <button
      type="button"
      className="pd-usage-refresh"
      aria-label={`Refresh usage for ${named(box.title)}`}
      aria-disabled={!able || undefined}
      aria-busy={spinning || undefined}
      title={title}
      onClick={able ? () => refresh.ask(box.bots) : undefined}
    >
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d="M10 6a4 4 0 1 1-1.2-2.85M10 1.25v2.3H7.7" />
      </svg>
    </button>
  );
};

/**
 * A box's title row: the account, the refresh button when the box has one and the chevron. The chevron is the button,
 * stretched over the row by its CSS, so that a click on the account is one on it; the refresh button stands over that
 * stretch and takes its own clicks.
 */
const Head = ({
  box,
  open,
  onToggle,
  refresh,
}: {
  box: UsageBox;
  open: boolean;
  onToggle(): void;
  refresh: UsageRefresh | undefined;
}) => (
  <div className="pd-usage-head">
    <Cut className="pd-usage-title" text={box.title} keep={KEPT} />
    {refresh && <Refresh box={box} refresh={refresh} />}
    <button
      type="button"
      className="pd-usage-toggle"
      aria-expanded={open}
      aria-label={`Usage details for ${named(box.title)}`}
      onClick={onToggle}
    >
      <svg viewBox="0 0 10 10" aria-hidden="true">
        <path d={open ? "M1.5 6.5L5 3L8.5 6.5" : "M1.5 3.5L5 7L8.5 3.5"} />
      </svg>
    </button>
  </div>
);

/** Draws again each minute while `ticking`, so that a reset counts down. */
function useMinutes(ticking: boolean): void {
  const [, tick] = useReducer((beat: number) => beat + 1, 0);
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, [ticking]);
}

const unheard = () => () => {};
const unchanged = () => unheard;

/** A box for each account of the listed bots, and nothing when none has told its usage. */
export function UsageBoxes({
  store,
  devices,
  folds,
  refresh,
}: {
  store: ReadingStore;
  /** The device list as the link last told it; none before it is read. */
  devices: DevicesState | undefined;
  /** Without it, every box is open and has no chevron. */
  folds?: UsageFolds;
  /** Without it, no box has a refresh button. It stands in a title row, so a box with no chevron has none either. */
  refresh?: UsageRefresh;
}) {
  const reading = useSyncExternalStore(store.subscribe, () => store.snapshot().reading);
  useSyncExternalStore(refresh?.subscribe ?? unheard, refresh?.snapshot ?? unchanged);
  const usages = refresh ? refresh.usages(reading.usages) : reading.usages;
  const now = Date.now();
  const boxes = usageBoxes(usageBots(reading, devices), windows(usages), apiBots(usages), now);
  useMinutes(boxes.length > 0);
  return boxes.map((box) => {
    const rows = usageRows(box, now);
    // An API box has nothing to open onto.
    const fold = box.api ? undefined : folds;
    const open = !fold || box.bots.some((bot) => fold.open.includes(bot));
    return (
      // Keyed by the box's own id: neither a box that arrives before this one nor a bot that joins it may take or remount its focused button.
      <section key={box.id} className="pd-usage" aria-label="Usage">
        <div className="pd-usage-account">
          {fold ? (
            <Head
              box={box}
              open={open}
              onToggle={() => fold.onToggle(box.bots, !open)}
              refresh={refresh}
            />
          ) : (
            <Cut className="pd-usage-title" text={box.title} keep={KEPT} />
          )}
          {open && <bdi className="pd-usage-plan">{box.plan}</bdi>}
        </div>
        {!open && rows.length > 0 && <Donuts rows={rows} />}
        {!folds && <Warnings box={box} />}
        {open &&
          rows.map((row) => (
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
                <div
                  className="pd-usage-fill"
                  style={{ width: `${Math.min(row.percent, 100)}%` }}
                />
              </div>
            </div>
          ))}
        {folds && <Warnings box={box} />}
      </section>
    );
  });
}

/** The box's login warnings as one block, and nothing when it has none. */
const Warnings = ({ box }: { box: UsageBox }) =>
  box.signedOut?.length || box.endsSoon || box.ended ? (
    <div className="pd-usage-warnings">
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
    </div>
  ) : null;
