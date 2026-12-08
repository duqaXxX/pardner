/** New channel (`ChannelSheet.swift`): the name, which is required. Bots are set up in the channel later. */
import { useState } from "react";
import { ChannelName } from "./channel-name.tsx";
import { FormWindow, useAct } from "./form-window.tsx";
import { host } from "./host.ts";
import { createProblem } from "./sentences.ts";
import { useReady } from "./source.ts";

export function NewChannel() {
  const [name, setName] = useState("");
  const ready = useReady();
  const act = useAct();
  return (
    <FormWindow
      windowTitle="New Channel"
      title="New channel"
      button="Create"
      buttonLabel="Create the channel"
      disabled={!ready || act.working || name === ""}
      problem={act.problem}
      onSubmit={() => act.run(async () => createProblem(await host.createChannel({ name })))}
    >
      <ChannelName
        title="Channel name"
        label="Channel name"
        hint="Lowercase letters, digits, - and _. Bots join when you first mention them in the channel."
        value={name}
        onChange={(next) => {
          setName(next);
          act.say(undefined);
        }}
      />
    </FormWindow>
  );
}
