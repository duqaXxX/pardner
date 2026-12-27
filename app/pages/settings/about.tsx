/**
 * The About pane (versions and updates design, unit 2): the app, each bot and each relay with its version, a development build marked
 * with its commit, the Update button of each part that has one, and where an update that runs stands. The release app's own update is here
 * too: the keys it carries, the version its signature check offered, and the state the last try ended in. It is the one place an update
 * starts from, so the one place its blocks are shown.
 */
import { shownInProse } from "../../../src/notification/marks.ts";
import { Button } from "../shared/components/button.tsx";
import { shownBot } from "../shared/reading/naming.ts";
import { useReadingState } from "../shared/reading/use-reading.ts";
import { NO_RELAY } from "../shared/sentences.ts";
import { linkWarning } from "../updates/together.ts";
import { appUpdateView, appVersionWord, versionWord } from "../updates/view.ts";
import { Pane } from "./pane.tsx";
import { reading, updateApp, useLink, useVersions } from "./source.ts";
import {
  BotNotes,
  botsByName,
  LinkNotice,
  RelayRow,
  RelayVersion,
  RestartQuestion,
  relaysOf,
  UpdateButton,
} from "./updates.tsx";

const NOT_READ = "Pardner has not read the versions yet.";

export function AboutPane() {
  const versions = useVersions();
  const known = useReadingState(reading);
  const bots = botsByName(versions?.bots ?? [], known);
  // The app's own update is told from the launch, before the main window has read the bots: a state with no reading is not "no bots".
  const read = versions !== undefined && versions.unread !== true;
  const relays = relaysOf(bots);
  const { relay } = useLink();
  const own = appUpdateView(versions?.appUpdate, bots, relay?.version, versions?.app);
  return (
    <Pane title="About" subtitle="The versions of Pardner on this Mac, your bots and their relays.">
      <div className="pd-settings-field">
        <h3>This app</h3>
        <div className="pd-settings-card pd-surface">
          <span className="pd-settings-state">Pardner</span>
          <span className="pd-settings-value" data-value="app-version">
            {versions === undefined ? "unknown" : (appVersionWord(versions) ?? "unknown")}
          </span>
        </div>
        <LinkNotice warning={linkWarning(relay)} />
        {own !== undefined && (
          <div className="pd-settings-card pd-surface">
            <div className="pd-devices-info">
              {own.notes.map((note) => (
                <p key={note} className="pd-devices-muted" data-value="app-update">
                  {note}
                </p>
              ))}
            </div>
            {own.button !== undefined && (
              <Button
                aria-label="Update Pardner"
                disabled={own.button.disabled}
                title={own.button.reason}
                onClick={updateApp}
              >
                {own.button.label}
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="pd-settings-field">
        <h3>Bots</h3>
        {!read && <p className="pd-settings-note">{NOT_READ}</p>}
        {read && bots.length === 0 && <p className="pd-settings-note">No bots yet.</p>}
        {bots.map((bot) => (
          <div className="pd-settings-card pd-surface" key={bot.bot}>
            <div className="pd-devices-info">
              <div className="pd-devices-title">{shownInProse(shownBot(bot.bot, known))}</div>
              <p className="pd-devices-muted" data-value="bot-version">
                Version {versionWord(bot)}
                {bot.newer !== undefined && `, ${bot.newer} is out`}
              </p>
              <BotNotes bot={bot} />
              <RestartQuestion bot={bot} name={shownBot(bot.bot, known)} known={known} />
            </div>
            <UpdateButton bot={bot} name={shownBot(bot.bot, known)} />
          </div>
        ))}
      </div>
      <div className="pd-settings-field">
        <h3>Relays</h3>
        {relays.length === 0 &&
          // With no row the link may still know the version: to say none is known would deny the version a warning above names.
          (relay?.version === undefined ? (
            <p className="pd-settings-note">{NO_RELAY}</p>
          ) : (
            <RelayVersion version={relay.version} />
          ))}
        {relays.map(({ bot, relay }) => (
          <RelayRow key={`${bot.bot} ${relay.name}`} bot={bot} relay={relay} known={known} />
        ))}
      </div>
    </Pane>
  );
}
