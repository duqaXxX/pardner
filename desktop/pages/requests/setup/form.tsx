/**
 * The set-up window of a bot in a channel: the folder the bot works in, what its new threads start with, and the
 * button, which Return presses. It draws what `setupView` says and decides nothing.
 */
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { FormWindow } from "../../form/form-window.tsx";
import { host } from "../../form/host.ts";
import type { Form } from "../../form/types.ts";
import { Avatar } from "../../shared/avatar.tsx";
import { shownInProse } from "../../shared/markdown/marks.ts";
import { botPictures } from "../../shared/reading/naming.ts";
import { ADVISOR_OFF, type Switches } from "../../shared/reading/session-settings.ts";
import { ADVISOR_HINT, FILTER_PROMPT, setupView } from "./model.ts";
import { botSetup } from "./run.ts";
import { openWorld } from "./world.ts";
import "./setup.css";

/** The two controls: each a pair of segments, off first. */
const SWITCHES = [
  { key: "plan", label: "Mode", segments: ["Normal", "Plan"] },
  { key: "bypass", label: "Bypass", segments: ["Off", "On"] },
] as const satisfies readonly {
  key: keyof Switches;
  label: string;
  segments: readonly [off: string, on: string];
}[];

/** A path on one line, its start cut off when it does not fit: the end of it is what tells folders apart. */
function Path({ children }: { children: string }) {
  return (
    <span className="pd-setup-path">
      <bdi dir="ltr">{children}</bdi>
    </span>
  );
}

/** The window's content for `form`, with a run of its own for as long as it is open. */
export function BotSetup({ form }: { form: Extract<Form, { is: "setup" }> }) {
  const [{ world, setup }] = useState(() => {
    const world = openWorld();
    return { world, setup: botSetup(form, { host, world }) };
  });
  const state = useSyncExternalStore(setup.subscribe, setup.snapshot);
  const seen = useSyncExternalStore(world.subscribe, world.get);
  const view = setupView(form, seen, state);
  const field = useRef<HTMLInputElement>(null);
  const ids = {
    folder: useId(),
    model: useId(),
    effort: useId(),
    advisor: useId(),
    advisorHint: useId(),
    plan: useId(),
    bypass: useId(),
  };
  const valuesOff = view.pickersOff !== undefined || !view.editing;

  useEffect(() => field.current?.focus(), []);
  // The folder the window opens with is selected, as an AppKit field that takes the focus: typing replaces it and filters.
  const prefill = state.typed === undefined ? view.folder : "";
  useLayoutEffect(() => {
    if (prefill !== "") field.current?.select();
  }, [prefill]);
  useEffect(() => {
    // Return presses the button wherever the focus is, as a default action does; a field, a radio and a button act on their own.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.repeat || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest("input, select, button")) return;
      void setup.submit();
    };
    document.addEventListener("keydown", onKey);
    // The window going, by its red button too, sends nothing more.
    window.addEventListener("pagehide", setup.stop);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("pagehide", setup.stop);
    };
  }, [setup]);

  return (
    <FormWindow
      className="pd-setup"
      windowTitle="Bot Setup"
      title={
        <>
          <Avatar
            name={view.markName}
            pictures={botPictures(form.bot, seen.reading)}
            bot
            size={24}
          />
          <span>{view.title}</span>
        </>
      }
      button={view.button}
      buttonLabel={view.button}
      disabled={!view.canSubmit}
      problem={view.problem}
      note={view.waiting ?? view.note}
      onSubmit={() => void setup.submit()}
      onClose={setup.stop}
    >
      {view.subtitle !== undefined && <p className="pd-setup-subtitle">{view.subtitle}</p>}
      <div className="pd-setup-block">
        <div className="pd-setup-heading">
          <label htmlFor={ids.folder} className="pd-setup-title">
            Folder
          </label>
          <span className="pd-setup-place">
            <span>{view.root === undefined ? view.place : `${view.place}, under `}</span>
            {view.root !== undefined && <Path>{view.root}</Path>}
          </span>
        </div>
        <input
          ref={field}
          id={ids.folder}
          type="text"
          className="pd-field-input pd-setup-field"
          placeholder={FILTER_PROMPT}
          autoComplete="off"
          spellCheck={false}
          value={view.folder}
          disabled={!view.editing}
          onChange={(event) => setup.type(event.target.value)}
        />
        <div className="pd-setup-list scroll">
          {view.rows.map((row) => (
            <button
              key={row.path}
              type="button"
              className="pd-setup-row"
              aria-pressed={row.chosen}
              disabled={!view.editing}
              // The focus stays in the field, so that Return still presses the button.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setup.pick(row.path)}
            >
              <Path>{row.label}</Path>
              {row.chosen && <span aria-hidden="true">{"\u2713"}</span>}
            </button>
          ))}
          {view.folderLine !== undefined && <p className="pd-setup-none">{view.folderLine}</p>}
        </div>
        {view.shownSelected !== undefined && (
          <p className="pd-setup-selected">
            <span>Selected: </span>
            <Path>{view.shownSelected}</Path>
          </p>
        )}
      </div>
      <div className="pd-setup-block">
        <p className="pd-setup-title">New threads start with</p>
        <div className="pd-setup-pickers">
          <label htmlFor={ids.model}>Model</label>
          <select
            id={ids.model}
            value={view.choice.model}
            disabled={valuesOff}
            title={view.pickersOff}
            onChange={(event) => setup.choose({ model: event.target.value })}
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
            disabled={valuesOff || view.efforts === undefined}
            title={view.pickersOff}
            onChange={(event) => setup.choose({ effort: event.target.value })}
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
            disabled={valuesOff}
            title={view.pickersOff}
            onChange={(event) =>
              setup.choose({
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
                      disabled={valuesOff}
                      onChange={() => setup.flip({ [key]: at === 1 })}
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
    </FormWindow>
  );
}
