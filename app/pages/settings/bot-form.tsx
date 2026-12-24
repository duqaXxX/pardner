/**
 * The `Edit bot` form: a bot's picture, display name and description, in the form window, and under `Details` what this Mac knows of the bot:
 * its version, identifier, adder and position, and when it was read.
 * There is no Save: a field commits on Return, on losing the focus and as the window loses it or goes.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { composed, descriptionProblem, nameProblem } from "../../bot-name-rule.ts";
import { Field } from "../form/field.tsx";
import { FormWindow } from "../form/form-window.tsx";
import { host } from "../form/host.ts";
import { reading, useDevices, useVersions } from "../form/source.ts";
import type { Form } from "../form/types.ts";
import { takesCard } from "../shared/reading/naming.ts";
import type { ReadingSnapshot } from "../shared/reading/store.ts";
import { useReading } from "../shared/reading/use-reading.ts";
import { versionWord } from "../updates/view.ts";
import { BotMark } from "./bot-mark.tsx";
import { createBotModel, hasAvatar } from "./bot-model.ts";
import { DeviceFacts } from "./device-parts.tsx";
import { botAvatar, personPicture } from "./picture.ts";
import { PictureRow } from "./picture-row.tsx";
import "./devices.css";
import { webPictures } from "./picture-web.ts";

const all = (snapshot: ReadingSnapshot) => snapshot.reading;
const loadedOf = (snapshot: ReadingSnapshot) => snapshot.history.loaded;

export function EditBot({ form }: { form: Extract<Form, { is: "edit-bot" }> }) {
  const [model] = useState(() =>
    createBotModel(form.bot, {
      set: (request) => host.setBotNote(request),
      setCard: (request) => host.setBotCard(request),
      // A bot put back to an older version keeps its pending edit: a newer one goes with it, else it is hidden and lost.
      takesCard: () => {
        const { profiles, botCards } = reading.snapshot().reading;
        return takesCard(profiles, form.bot) || botCards.has(form.bot);
      },
      picture: (source, card) => (card ? personPicture : botAvatar)(source, webPictures(host)),
    }),
  );
  const state = useSyncExternalStore(model.subscribe, model.get);
  const known = useReading(reading, all);
  const loaded = useReading(reading, loadedOf);
  const devices = useDevices();
  const version = useVersions()?.bots.find((entry) => entry.bot === form.bot);
  const row = devices?.rows.find((one) => one.id === form.bot && one.kind === "bot");
  useEffect(() => {
    if (devices) model.fill(devices, known, loaded);
  }, [devices, known, loaded, model]);
  // The bot's handle is in its profile, which this window opened too late to hear.
  useEffect(() => void host.sync().catch(() => {}), []);
  useEffect(() => {
    const commit = () => model.commit();
    for (const name of ["beforeunload", "blur"]) window.addEventListener(name, commit);
    return () => {
      for (const name of ["beforeunload", "blur"]) window.removeEventListener(name, commit);
    };
  }, [model]);

  const handle = known.profiles.get(form.bot)?.name;
  // A bot that takes a card keeps the three itself; for any other they stay on this Mac.
  const here = takesCard(known.profiles, form.bot) ? "" : "Shown on this Mac only. ";
  const field = (what: "name" | "description") => ({
    value: state[what],
    onChange: (event: { target: { value: string } }) => model.type(what, event.target.value),
    onKeyDown: (event: { key: string; nativeEvent: { isComposing: boolean } }) => {
      if (event.key === "Enter" && !event.nativeEvent.isComposing) model.commit();
    },
    onBlur: () => model.commit(),
  });

  return (
    <FormWindow windowTitle="Edit Bot" title="Edit bot" problem={state.problem}>
      {state.filled && (
        <>
          <PictureRow
            hint={`${here}Click it to choose one, or drop an image on it. With none, the bot's icon or initial shows.`}
            problem={state.avatarProblem}
            mark={
              <BotMark
                bot={form.bot}
                reading={known}
                size={48}
                name={state.name || handle || "Bot"}
                chosen={state.avatar}
              />
            }
            remove={hasAvatar(state) ? "Remove the picture" : undefined}
            onRemove={() => model.removeAvatar()}
            host={host}
            onChoose={(source) => void model.choose(source)}
          />
          <Field
            title="Name"
            hint="Leave it empty to show the bot's handle."
            error={nameProblem(composed(state.name))}
            aria-label="Display name"
            placeholder={handle}
            {...field("name")}
          />
          <Field
            title="Description"
            hint="One line under the name. Leave it empty for none."
            error={descriptionProblem(composed(state.description))}
            aria-label="Description"
            opens={false}
            {...field("description")}
          />
          {devices && row && (
            <section className="pd-form-details">
              <h2>Details</h2>
              {version && (
                <div className="pd-devices-facts">
                  <p>Version {versionWord(version)}</p>
                </div>
              )}
              <DeviceFacts devices={devices} row={row} reading={known} />
            </section>
          )}
        </>
      )}
    </FormWindow>
  );
}
