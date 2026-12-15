/**
 * The Bots pane (P9 design 4.5): each active bot with its light, its
 * account and usage, `Edit…` and `Remove`; until the device list is read, the bots whose profile the
 * channels carry, with nothing to press.
 */
import { useEffect, useReducer, useSyncExternalStore } from "react";
import type { DeviceRow, DevicesState } from "../../host-interface.ts";
import { Button } from "../shared/components/button.tsx";
import { shownInProse } from "../shared/markdown/marks.ts";
import { botLight, type Presence } from "../shared/presence.ts";
import { apiBots, windows } from "../shared/reading/derived.ts";
import { isLabel } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import { usageLine } from "../shared/reading/session-text.ts";
import type { UsageBot } from "../shared/reading/usage-box.ts";
import { usageBots } from "../shared/usage/bots.ts";
import { botLine, versionWord } from "../updates/view.ts";
import { BotMark } from "./bot-mark.tsx";
import { PagedPane } from "./device-pages.tsx";
import { DeviceFacts, Name, Status } from "./device-parts.tsx";
import { canRemove, type DevicesPaneState, ready } from "./devices-model.ts";
import { model, presence } from "./devices-source.ts";
import { titleOf } from "./devices-words.ts";
import { host } from "./host.ts";
import { useLink, useVersions } from "./source.ts";
import { BotNotes, UpdateButton } from "./updates.tsx";

const LIGHTS = { online: "Online", offline: "Offline", unknown: "Unknown" };

const edit = (bot: string) =>
  void host
    .openWindow({ content: { kind: "form", form: { is: "edit-bot", bot } } })
    .catch(() => {});

/** Draws again each minute, so that a reset counts down and goes once it has passed. */
function useMinutes(): void {
  const [, tick] = useReducer((beat: number) => beat + 1, 0);
  useEffect(() => {
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, []);
}

function Bot(props: {
  bot: UsageBot;
  /** The device list's row; none until it is read. */
  row: DeviceRow | undefined;
  state: DevicesPaneState;
  known: ReadingState;
  presence: Presence;
}) {
  const { bot, row, state, known } = props;
  const { id, name, profile } = bot;
  const version = useVersions()?.bots.find((entry) => entry.bot === id);
  const devices: DevicesState = state.devices;
  const light = botLight(id, props.presence);
  // The handle, under the display name that hides it.
  const handle = known.profiles.get(id)?.name;
  const description = devices.notes[id]?.description;
  const usage = usageLine({
    profileRead: profile !== undefined,
    plan: profile?.plan,
    signedOut: profile?.login === "signed-out",
    loginEndsAt: profile?.loginEndsAt,
    windows: windows(known.usages).get(id),
    apiSeen: apiBots(known.usages).has(id),
    place: "bots",
    now: Date.now(),
  });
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
          <Name name={name} quoted={isLabel(id, known, row?.label)} />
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
        {version && (
          <p className="pd-devices-muted">
            {botLine(version) ?? `Version ${versionWord(version)}`}
          </p>
        )}
        {version && <BotNotes bot={version} />}
        {description !== undefined && <p className="pd-devices-description">{description}</p>}
        {row && <DeviceFacts devices={devices} row={row} reading={known} />}
      </div>
      {row && (
        <div className="pd-devices-acts">
          {version && <UpdateButton bot={version} name={name} />}
          <Button aria-label={`Edit ${shownInProse(name)}`} onClick={() => edit(id)}>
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
  useMinutes();
  const { devices } = state;
  const bots = usageBots(known, devices);
  const rows = new Map(
    devices.rows.filter((row) => row.kind === "bot" && row.active).map((row) => [row.id, row]),
  );
  return (
    <>
      <Status devices={devices} pane="Bots" reading={known} />
      {bots.length === 0 && (
        <p className="pd-devices-muted">
          {ready(devices) ? "No bots yet. Add one with Add a bot." : "Reading your devices…"}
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
