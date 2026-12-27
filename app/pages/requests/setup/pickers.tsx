/**
 * The five values a thread starts with, as pickers: the block of the set-up window ("New threads start with") and of the
 * message window. It draws a choice and says what the person did; what a pick changes is the window's.
 */
import { Fragment, useId } from "react";
import { shownInProse } from "../../../../src/notification/marks.ts";
import {
  ADVISOR_OFF,
  type SessionChoice,
  type Switches,
} from "../../shared/reading/session-settings.ts";
import type { PickersView } from "./choice.ts";
import { ADVISOR_HINT } from "./model.ts";
import "./setup.css";

/** The two controls: each a pair of segments, off first. */
const SWITCHES = [
  { key: "plan", label: "Mode", segments: ["Default", "Plan"] },
  { key: "bypass", label: "Bypass permissions", segments: ["Off", "On"] },
] as const satisfies readonly {
  key: keyof Switches;
  label: string;
  segments: readonly [off: string, on: string];
}[];

/** The block titled `title`: Model, Effort and Advisor, the Mode and Bypass controls, and their help; `off` leaves every control disabled. */
export function StartPickers(props: {
  title: string;
  view: PickersView;
  off: boolean;
  onChoose(change: Partial<SessionChoice>): void;
  onFlip(change: Partial<Switches>): void;
}) {
  const { title, view, off, onChoose, onFlip } = props;
  const ids = {
    model: useId(),
    effort: useId(),
    advisor: useId(),
    advisorHint: useId(),
    plan: useId(),
    bypass: useId(),
  };
  return (
    <div className="pd-setup-block">
      <p className="pd-setup-title">{title}</p>
      <div className="pd-setup-pickers">
        <label htmlFor={ids.model}>Model</label>
        <select
          id={ids.model}
          value={view.choice.model}
          disabled={off}
          title={view.pickersOff}
          onChange={(event) => onChoose({ model: event.target.value })}
        >
          {view.models.map((option) => (
            <option key={option.value} value={option.value}>
              {shownInProse(option.name)}
            </option>
          ))}
        </select>
        <label htmlFor={ids.effort}>Effort</label>
        <select
          id={ids.effort}
          value={view.choice.effort}
          disabled={off || view.efforts === undefined}
          title={view.pickersOff}
          onChange={(event) => onChoose({ effort: event.target.value })}
        >
          {view.efforts?.map((option) => (
            <option key={option.value} value={option.value}>
              {shownInProse(option.name)}
            </option>
          )) ?? <option value={view.choice.effort}>Not for this model</option>}
        </select>
        <label htmlFor={ids.advisor}>Advisor</label>
        <select
          id={ids.advisor}
          aria-describedby={ids.advisorHint}
          value={view.choice.advisor ?? ADVISOR_OFF}
          disabled={off}
          title={view.pickersOff}
          onChange={(event) =>
            onChoose({
              advisor: event.target.value === ADVISOR_OFF ? undefined : event.target.value,
            })
          }
        >
          {view.advisors.map((option) => (
            <option key={option.value} value={option.value}>
              {shownInProse(option.name)}
            </option>
          ))}
        </select>
        <p id={ids.advisorHint} className="pd-setup-hint">
          {ADVISOR_HINT}
        </p>
        {SWITCHES.map(({ key, label, segments }) => (
          <Fragment key={key}>
            <span id={ids[key]}>{label}</span>
            <div className="pd-setup-modes" role="radiogroup" aria-labelledby={ids[key]}>
              {segments.map((segment, at) => (
                <label key={segment} title={view.pickersOff}>
                  <input
                    type="radio"
                    name={key}
                    value={segment.toLowerCase()}
                    checked={view.switches[key] === (at === 1)}
                    disabled={off}
                    onChange={() => onFlip({ [key]: at === 1 })}
                  />
                  <span>{segment}</span>
                </label>
              ))}
            </div>
          </Fragment>
        ))}
      </div>
      <p className="pd-setup-help">{view.pickersOff ?? view.modeHelp}</p>
      {view.planNote !== undefined && <p className="pd-setup-note">{view.planNote}</p>}
    </div>
  );
}
