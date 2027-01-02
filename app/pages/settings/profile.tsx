/**
 * The Profile pane (`ProfilePane`, P9 design 4.5): the person's picture, name and id. Nothing is saved by a
 * button: a name commits on Return, on losing the focus, on leaving the pane and as the window loses the
 * focus or goes. Its model is held here, outside the component: an edit lives through a change of pane.
 */
import { useEffect, useSyncExternalStore } from "react";
import { Avatar } from "../shared/avatar.tsx";
import { Button } from "../shared/components/button.tsx";
import { Person } from "../shared/icons.tsx";
import type { ReadingSnapshot } from "../shared/reading/store.ts";
import { useReading } from "../shared/reading/use-reading.ts";
import { host } from "./host.ts";
import { Pane } from "./pane.tsx";
import { personPicture } from "./picture.ts";
import { PictureRow } from "./picture-row.tsx";
import { webPictures } from "./picture-web.ts";
import { createProfileModel, notice, picturesShown } from "./profile-model.ts";
import { hearRefused } from "./refused.ts";
import { reading, useLink } from "./source.ts";
import "./profile.css";

const NAME_HINT = "The name your other devices show for you.";
const NEEDS_ONE = `${NAME_HINT} Your profile needs one before it can be saved.`;

const profile = createProfileModel({
  shown: () => reading.snapshot().reading.profileShown,
  write: (patch) => host.setProfile(patch),
  fits: (name) => host.personNameFits({ name }),
  person: () => host.handoff().then((handoff) => handoff?.person),
  picture: (source) => personPicture(source, webPictures(host)),
});
reading.onValue((event) => {
  if (event.is === "profile-write") profile.written();
});
hearRefused(host, "person", profile.refused);
// The window closed by its red button, Command-W or Escape, and the one left for another: the call is
// posted and not waited for.
for (const name of ["beforeunload", "blur"])
  window.addEventListener(name, () => profile.commitName());

const shownProfile = (snapshot: ReadingSnapshot) => snapshot.reading.profileShown;

function Identity({ person }: { person: string }) {
  return (
    <div className="pd-settings-field">
      <h3>Your id</h3>
      <div className="pd-settings-card pd-surface">
        <span className="pd-settings-value" data-value="person">
          {person}
        </span>
        <Button
          aria-label="Copy your id"
          onClick={() => void host.writeClipboard({ text: person })}
        >
          Copy
        </Button>
      </div>
      <p className="pd-settings-hint">
        Your person id on this relay. A new device is given it when it is paired.
      </p>
    </div>
  );
}

export function ProfilePane() {
  const state = useSyncExternalStore(profile.subscribe, profile.get);
  const shown = useReading(reading, shownProfile);
  const { light } = useLink();
  useEffect(() => {
    profile.open();
    return () => profile.commitName();
  }, []);
  const name = state.edited ?? shown.name ?? "";
  const pictures = picturesShown(state, shown);
  const line = notice(shown, light);
  return (
    <Pane title="Profile" subtitle="How you appear on every device of yours.">
      <PictureRow
        hint="A square picture, 256 pixels at most. Click it to choose one, or drop an image on it."
        problem={state.pictureProblem}
        disabled={!shown.current}
        mark={
          <Avatar
            name={name}
            pictures={pictures}
            size={48}
            symbol={name === "" ? <Person /> : undefined}
          />
        }
        remove={pictures.length > 0 ? "Remove your picture" : undefined}
        onRemove={() => profile.removePicture()}
        host={host}
        onChoose={(source) => void profile.choose(source)}
      />
      <div className="pd-settings-field">
        <h3>Name</h3>
        <input
          type="text"
          className="pd-input pd-profile-name"
          aria-label="Your name"
          placeholder="Set your name"
          autoComplete="off"
          spellCheck={false}
          disabled={!shown.current}
          value={name}
          onChange={(event) => profile.type(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) profile.commitName();
          }}
          onBlur={() => profile.commitName()}
        />
        <p className="pd-settings-hint">{shown.base ? NAME_HINT : NEEDS_ONE}</p>
      </div>
      {state.person !== undefined && <Identity person={state.person} />}
      {line !== undefined && <p className="pd-settings-note">{line}</p>}
      {state.problem !== undefined && (
        <p className="pd-settings-problem pd-profile-problem">{state.problem}</p>
      )}
    </Pane>
  );
}
