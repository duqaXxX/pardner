/**
 * The Bots pane (P9 design 4.5): each active bot as a card of four lines (its name with its light, its account, its plan with usage and its
 * description) and one line more for each thing that needs attention, with `Edit…` and `Remove`; its details are in the Edit window.
 * Until the device list is read, the bots whose profile the channels carry, with nothing to press.
 */
import { useSyncExternalStore } from "react";
import { shownInProse } from "../../../src/notification/marks.ts";
import type { DeviceRow, DevicesState } from "../../host-interface.ts";
import { Button } from "../shared/components/button.tsx";
import { WithCommand } from "../shared/components/with-command.tsx";
import { useNow } from "../shared/now.ts";
import { activeBots, botLight, type Presence } from "../shared/presence.ts";
import { apiBots, windows } from "../shared/reading/derived.ts";
import { botDescription, botName, isLabel } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import { loginNote, usageLine } from "../shared/reading/session-text.ts";
import type { UsageBot } from "../shared/reading/usage-box.ts";
import { READING_DEVICES } from "../shared/sentences.ts";
import { usageBots } from "../shared/usage/bots.ts";
import { botLine, RELAY_NOTE } from "../updates/view.ts";
import { BotMark } from "./bot-mark.tsx";
import { PagedPane } from "./device-pages.tsx";
import { Name, Status } from "./device-parts.tsx";
import { canRemove, type DevicesPaneState, ready } from "./devices-model.ts";
import { model, presence } from "./devices-source.ts";
import { titleOf } from "./devices-words.ts";
import { host } from "./host.ts";
import { useLink, useVersions } from "./source.ts";
import { BotNotes, RestartQuestion, UpdateButton } from "./updates.tsx";

const LIGHTS = { online: "Online", offline: "Offline", unknown: "Unknown" };

const edit = (bot: string) =>
  void host
    .openWindow({ content: { kind: "form", form: { is: "edit-bot", bot } } })
    .catch(() => {});

function Bot(props: {
  bot: UsageBot;
  /** The device list's row; none until it is read. */
  row: DeviceRow | undefined;
  state: DevicesPaneState;
  known: ReadingState;
  presence: Presence;
}) {
  const { bot, row, state, known } = props;
  // The box's name is as drawn, a label in quotes; the card's own title quotes it by `Name`, and its mark takes it bare.
  const { id, name: shownName, profile } = bot;
  const name = botName(id, known);
  const version = useVersions()?.bots.find((entry) => entry.bot === id);
  const devices: DevicesState = state.devices;
  const light = botLight(id, props.presence);
  // The handle, under the display name that hides it.
  const handle = known.profiles.get(id)?.name;
  const description = botDescription(id, known, devices.notes[id]?.description);
  const now = Date.now();
  const signedOut = profile?.login === "signed-out";
  const usage = usageLine({
    profileRead: profile !== undefined,
    plan: profile?.plan,
    // The last windows of a signed-out bot may be old: the card shows its plan alone.
    windows: signedOut ? undefined : windows(known.usages).get(id),
    apiSeen: apiBots(known.usages).has(id),
    place: "bots",
    now,
  });
  // A login line is the account's, so it needs the profile; a bot older than the field says none.
  const login = loginNote({
    signedOut,
    loginEndsAt: profile?.loginEndsAt,
    now,
  });
  const update = version && botLine(version);
  return (
    <div className="pd-devices-bot">
      <span className="pd-devices-mark">
        <BotMark bot={id} reading={known} size={32} name={name} />
        {row && (
          <span
            className="pd-devices-light"
            data-light={light}
            role="img"
            aria-label={LIGHTS[light]}
            title={LIGHTS[light]}
          />
        )}
      </span>
      <div className="pd-devices-info">
        <div className="pd-devices-title">
          <Name name={name} quoted={isLabel(id, known)} />
        </div>
        {handle !== undefined && handle !== name && (
          <p className="pd-devices-muted">{shownInProse(handle)}</p>
        )}
        {/* The bot writes its profile in your space: until it is read, it is not seen yet. */}
        {profile === undefined ? (
          <p className="pd-devices-muted">Not seen yet</p>
        ) : (
          profile.account !== undefined && (
            <p className="pd-devices-muted">{shownInProse(profile.account)}</p>
          )
        )}
        {usage !== undefined && <p className="pd-devices-muted">{shownInProse(usage)}</p>}
        {description !== undefined && <p className="pd-devices-description">{description}</p>}
        {/* One line for each thing that needs attention, below the four: the update, the login, the relay, then what an update says of itself. */}
        {update !== undefined && <p className="pd-devices-muted">{update}</p>}
        {login !== undefined && <p className="pd-devices-warning">{login}</p>}
        {version?.blockedKind === "by-hand" && (
          <p className="pd-devices-muted">
            <WithCommand sentence={RELAY_NOTE} />
          </p>
        )}
        {version && <BotNotes bot={version} card />}
        {version && <RestartQuestion bot={version} name={shownName} known={known} />}
      </div>
      {row && (
        <div className="pd-devices-acts">
          {version && <UpdateButton bot={version} name={shownName} />}
          <Button aria-label={`Edit ${shownInProse(shownName)}`} onClick={() => edit(id)}>
            Edit…
          </Button>
          <Button
            aria-label={`Remove ${titleOf(row, known)}`}
            disabled={!canRemove(state, row)}
            onClick={() => model.askRemoval(id, "Bots")}
          >
            Remove
          </Button>
        </div>
      )}
    </div>
  );
}

function BotList({ state, known }: { state: DevicesPaneState; known: ReadingState }) {
  const { light } = useLink();
  const { present } = useSyncExternalStore(presence.subscribe, presence.get);
  // Draws again each minute, so that a reset counts down and goes once it has passed.
  useNow(60_000);
  const { devices } = state;
  const bots = usageBots(known, devices);
  const rows = new Map(activeBots(devices).map((row) => [row.id, row]));
  return (
    <>
      <Status devices={devices} pane="Bots" reading={known} />
      {bots.length === 0 && (
        <p className="pd-devices-muted">
          {ready(devices) ? "No bots yet. Add one with Add a bot." : READING_DEVICES}
        </p>
      )}
      {bots.map((bot) => (
        <Bot
          key={bot.id}
          bot={bot}
          row={rows.get(bot.id)}
          state={state}
          known={known}
          presence={{ light, present }}
        />
      ))}
      <p className="pd-settings-note">
        To add a bot, run <code className="pd-devices-command">pardner setup</code> on its machine
        and paste the pairing string it prints into Add a bot.
      </p>
    </>
  );
}

export const BotsPane = () => (
  <PagedPane
    pane="Bots"
    subtitle="Every bot that holds your keys."
    add="Add a bot"
    back="Back to the bots"
    list={(state, known) => <BotList state={state} known={known} />}
  />
);
