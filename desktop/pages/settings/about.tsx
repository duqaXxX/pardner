/**
 * The About pane (versions and updates design, unit 2): the app, each bot and each relay with its version, a development build marked
 * with its commit, the Update button of each part that has one, and where an update that runs stands. The app does not update itself yet.
 * It is the one place an update starts from, so the one place its blocks are shown.
 */
import { shownInProse } from "../shared/markdown/marks.ts";
import { botName } from "../shared/reading/naming.ts";
import { useReading } from "../shared/reading/use-reading.ts";
import { Pane } from "./pane.tsx";
import { reading, useVersions } from "./source.ts";
import { BotNotes, RelayRow, relaysOf, UpdateButton, versionWord } from "./updates.tsx";

const NO_RELAY =
  "No bot reports a relay that runs from its copy, so the version of the relay is not known here.";
const NOT_READ = "Pardner has not read the versions yet.";

export function AboutPane() {
  const versions = useVersions();
  const known = useReading(reading, (snapshot) => snapshot.reading);
  const bots = versions?.bots ?? [];
  const relays = relaysOf(bots);
  return (
    <Pane title="About" subtitle="The versions of Pardner on this Mac, your bots and their relays.">
      <div className="pd-settings-field">
        <h3>This app</h3>
        <div className="pd-settings-card">
          <span className="pd-settings-state">Pardner</span>
          <span className="pd-settings-value" data-value="app-version">
            {versions === undefined ? "unknown" : versionWord({ version: versions.app })}
          </span>
        </div>
      </div>
      <div className="pd-settings-field">
        <h3>Bots</h3>
        {versions === undefined && <p className="pd-settings-note">{NOT_READ}</p>}
        {versions !== undefined && bots.length === 0 && (
          <p className="pd-settings-note">No bots yet.</p>
        )}
        {bots.map((bot) => (
          <div className="pd-settings-card" key={bot.bot}>
            <div className="pd-devices-info">
              <div className="pd-devices-title">{shownInProse(botName(bot.bot, known))}</div>
              <p className="pd-devices-muted" data-value="bot-version">
                Version {versionWord(bot)}
                {bot.newer !== undefined && `, ${bot.newer} is out`}
              </p>
              <BotNotes bot={bot} />
            </div>
            <UpdateButton bot={bot} name={botName(bot.bot, known)} />
          </div>
        ))}
      </div>
      <div className="pd-settings-field">
        <h3>Relays</h3>
        {relays.length === 0 && <p className="pd-settings-note">{NO_RELAY}</p>}
        {relays.map(({ bot, relay }) => (
          <RelayRow key={`${bot.bot} ${relay.name}`} bot={bot} relay={relay} known={known} />
        ))}
      </div>
    </Pane>
  );
}
