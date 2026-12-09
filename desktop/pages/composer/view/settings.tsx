/**
 * The session settings of a thread's composer (`SessionSettingsView.swift`): the `Session settings` button and its popover with the model,
 * the effort and the mode. The pickers show what the bot reported, never the value just sent; a pick is one control prompt to the bot. The
 * bot's names are drawn as text.
 */
import { useId } from "react";
import { modeTitle, type SessionMode } from "../../shared/reading/session-settings.ts";
import type { Where } from "../model/availability.ts";
import { chooseEffort, chooseMode, chooseModel } from "../model/control.ts";
import { type SettingsView, settingsView } from "../model/settings.ts";
import type { Controller } from "./controller.ts";
import { Sparkles } from "./icons.tsx";
import { Tool } from "./tool.tsx";

const MODES: readonly SessionMode[] = ["normal", "plan", "bypass"];

function Pickers({
  view,
  where,
  controller,
}: {
  view: SettingsView;
  where: Where;
  controller: Controller;
}) {
  const ids = { model: useId(), effort: useId(), mode: useId() };
  const send = (prompt: ReturnType<typeof chooseMode>) => {
    if (prompt) void controller.command(prompt);
  };
  const { model, effort, mode } = view;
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
      <span id={ids.mode}>Mode</span>
      {/* Toggle buttons, not radios: a radio's arrow keys move the choice, and a move here would be a mode change sent to the bot. A pick is a click, Enter or Space. */}
      <fieldset className="pd-settings-modes" aria-labelledby={ids.mode}>
        {MODES.map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={mode.value === one}
            title={mode.off || undefined}
            disabled={mode.off !== undefined}
            onClick={() => send(chooseMode(where, one))}
          >
            {modeTitle(one)}
          </button>
        ))}
      </fieldset>
    </div>
  );
}

/** The sparkles button of a thread's composer, off while the composer cannot command, and the popover it opens. */
export function SessionSettings({ where, controller }: { where: Where; controller: Controller }) {
  const view = settingsView(where);
  const id = useId();
  return (
    <>
      <Tool label="Session settings" off={view.off} popoverTarget={id} anchored>
        <Sparkles />
      </Tool>
      <div id={id} popover="auto" className="pd-settings">
        <h2 className="pd-settings-heading">{view.heading}</h2>
        <Pickers view={view} where={where} controller={controller} />
        {view.model.off ? <p className="pd-settings-note">{view.model.off}</p> : null}
        <hr />
        <p className="pd-settings-foot">{view.footnote}</p>
      </div>
    </>
  );
}
