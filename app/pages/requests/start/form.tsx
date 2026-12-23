/**
 * The message window: what a message that opens a thread is sent with, chosen before it goes, and the Send that sends it. It draws what
 * `startView` says and decides nothing. Return is Send wherever the focus is, and Escape and the traffic lights are Cancel. A phone draws
 * it as a sheet.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { FormWindow } from "../../form/form-window.tsx";
import { useDoor } from "../../form/frame.ts";
import type { Form } from "../../form/types.ts";
import { Avatar } from "../../shared/avatar.tsx";
import { botPictures } from "../../shared/reading/naming.ts";
import { StartPickers } from "../setup/pickers.tsx";
import { useOpenWorld } from "../setup/world.ts";
import { startView } from "./model.ts";
import { startRun } from "./run.ts";
import "../setup/setup.css";

/** The note beside the buttons: choosing here changes no default. */
const NOTE = "The channel's defaults stay.";

/** The window's content for `form`, with a run of its own for as long as it is open. */
export function NewThread({ form }: { form: Extract<Form, { is: "start" }> }) {
  const door = useDoor();
  const openScreenWorld = useOpenWorld();
  const [{ world, run }] = useState(() => {
    const world = openScreenWorld();
    return { world, run: startRun(form, { host: door, world }) };
  });
  useEffect(() => run.stop, [run]);
  const state = useSyncExternalStore(run.subscribe, run.snapshot);
  const seen = useSyncExternalStore(world.subscribe, world.get);
  const view = startView(form, seen, state);

  useEffect(() => {
    // Return is Send wherever the focus is, a button, a radio or a closed picker included: no click and no native submit follows it. A held
    // Return repeats into the window (the composer's key was down when it opened) and sends nothing, and so does a composition. A picker's
    // open menu is the system's own and takes its Return, which no page hears.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      if (!event.repeat) void run.send();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [run]);

  return (
    <FormWindow
      className="pd-setup"
      windowTitle="Send Message"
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
      button="Send"
      buttonLabel="Send"
      cancel
      disabled={!view.canSend}
      problem={view.problem}
      note={NOTE}
      onPress={() => void run.send()}
    >
      {view.offline !== undefined && <p className="pd-setup-subtitle">{view.offline}</p>}
      <StartPickers
        title="Send with"
        view={view}
        off={view.pickersOff !== undefined || view.sending}
        onChoose={run.choose}
        onFlip={run.flip}
      />
    </FormWindow>
  );
}
