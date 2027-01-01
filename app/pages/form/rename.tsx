/** A channel's name or this Mac's: one field, filled with the name now shown, and Save. */
import { useState } from "react";
import { codePoints } from "../../../src/protocol/shape.ts";
import { NAME_RULE } from "../shared/sentences.ts";
import { ChannelName } from "./channel-name.tsx";
import { Field } from "./field.tsx";
import { FormWindow, useAct } from "./form-window.tsx";
import { host } from "./host.ts";
import { nameProblem } from "./sentences.ts";
import { useReady } from "./source.ts";
import type { Form } from "./types.ts";

export function Rename({ form }: { form: Extract<Form, { is: "rename" }> }) {
  const { what, target, current } = form;
  const [name, setName] = useState(current ?? "");
  const ready = useReady();
  const act = useAct();
  const title = what === "channel" ? "Channel name" : "This Mac's name";
  // A name has no space at either end.
  const text = name.trim();
  const edit = (next: string) => {
    setName(next);
    act.say(undefined);
  };

  function save() {
    // The host takes no longer name than the protocol does, and would refuse the request whole.
    if (what === "device" && !codePoints(64).is(text)) return act.say(NAME_RULE);
    act.run(async () => nameProblem(await host.setName({ what, target, text }), what));
  }

  return (
    <FormWindow
      windowTitle={what === "channel" ? "Rename Channel" : "Rename This Mac"}
      title={title}
      button="Save"
      buttonLabel="Save the name"
      disabled={!ready || act.working || text === "" || text === current}
      problem={act.problem}
      onSubmit={save}
    >
      {what === "channel" ? (
        <ChannelName
          title="Name"
          label={title}
          hint="Lowercase letters, digits, - and _. A space becomes a -."
          own={target}
          value={name}
          onChange={edit}
        />
      ) : (
        <Field
          title="Name"
          hint="The name your other devices show for this Mac."
          aria-label={title}
          value={name}
          onChange={(event) => edit(event.target.value)}
        />
      )}
    </FormWindow>
  );
}
