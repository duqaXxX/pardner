/**
 * The session settings of a thread's composer: the `Session settings` button and its popover with the model,
 * the effort, the mode and bypass. The pickers show what the bot reported, never the value just sent; a pick is one control prompt to the bot.
 * The bot's names are drawn as text.
 */
import { Fragment, useId } from "react";
import { Sentence } from "../../panels/column/sentence.tsx";
import { Sparkles } from "../../shared/icons.tsx";
import type { Switches } from "../../shared/reading/session-settings.ts";
import type { Where } from "../model/availability.ts";
import { chooseEffort, chooseModel, pressSwitch } from "../model/control.ts";
import { type SettingsView, settingsView } from "../model/settings.ts";
import type { Controller } from "./controller.ts";
import { useComposer } from "./hooks.ts";
import { Tool } from "./tool.tsx";

function Pickers({
  view,
  where,
  controller,
}: {
  view: SettingsView;
  where: Where;
  controller: Controller;
}) {
  const ids = { model: useId(), effort: useId(), plan: useId(), bypass: useId() };
  const send = (control: ReturnType<typeof chooseModel>) => {
    if (control) void controller.command(control);
  };
  const { model, effort, mode, bypass } = view;
  const switches: readonly [keyof Switches, string, typeof mode | typeof bypass][] = [
    ["plan", "Mode", mode],
    ["bypass", "Bypass permissions", bypass],
  ];
  return (
    <div className="pd-settings-pickers">
      <label htmlFor={ids.model}>Model</label>
      <select
        id={ids.model}
        value={model.value ?? ""}
        disabled={model.off !== undefined}
        title={model.off || undefined}
        onChange={(event) => send(chooseModel(where, event.target.value))}
      >
        {model.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.name}
          </option>
        ))}
      </select>
      <label htmlFor={ids.effort}>Effort</label>
      <select
        id={ids.effort}
        value={effort.value ?? ""}
        disabled={effort.off !== undefined}
        title={effort.off || undefined}
        onChange={(event) => send(chooseEffort(where, event.target.value))}
      >
        {effort.options?.map((option) => (
          <option key={option.value} value={option.value}>
            {option.name}
          </option>
        )) ?? <option value={effort.value ?? ""}>{effort.notForModel}</option>}
      </select>
      {/* Toggle buttons, not radios: a radio's arrow keys move the choice, and a move here would be a mode change sent to the bot. A pick is a click, Enter or Space. */}
      {switches.map(([which, label, control]) => (
        <Fragment key={which}>
          <span id={ids[which]}>{label}</span>
          <fieldset className="pd-settings-modes" aria-labelledby={ids[which]}>
            {control.options.map((option, at) => {
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={control.value === option.value}
                  title={control.off || undefined}
                  disabled={control.off !== undefined}
                  onClick={() => send(pressSwitch(where, which, at === 1))}
                >
                  {option.name}
                </button>
              );
            })}
          </fieldset>
        </Fragment>
      ))}
    </div>
  );
}

/** The sparkles button of a thread's composer, off while the composer cannot command, and the popover it opens. */
export function SessionSettings({ where, controller }: { where: Where; controller: Controller }) {
  const view = settingsView(where);
  const id = useId();
  const { refusedSet } = useComposer(controller);
  return (
    <>
      <Tool label="Session settings" off={view.off} popoverTarget={id} anchored>
        <Sparkles />
      </Tool>
      <div id={id} popover="auto" className="pd-settings">
        <h2 className="pd-settings-heading">{view.heading}</h2>
        <Pickers view={view} where={where} controller={controller} />
        {refusedSet !== undefined && (
          <p className="pd-settings-note" role="status">
            <Sentence words={refusedSet} />
          </p>
        )}
        {view.help !== undefined && <p className="pd-settings-help">{view.help}</p>}
        {view.planNote !== undefined && <p className="pd-settings-plan">{view.planNote}</p>}
        {view.model.off ? <p className="pd-settings-note">{view.model.off}</p> : null}
        <hr />
        <p className="pd-settings-foot">{view.footnote}</p>
      </div>
    </>
  );
}
