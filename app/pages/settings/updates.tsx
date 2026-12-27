/**
 * What About, Bots and Relay draw of the versions in common (versions and updates design, unit 2): a bot's Update button with the
 * reason it is off, the line of an update that runs, the relays a bot lists, and of the relay this Mac talks to its version and why
 * the app cannot work with it. What is offered, and when, is `updates/view.ts`'s; what cannot work together, `updates/together.ts`'s.
 */
import { shownInProse } from "../../../src/notification/marks.ts";
import {
  moreWords,
  notSentWords,
  RESTART_CANCEL,
  RESTART_CANCEL_SAYS,
  RESTART_CARD,
  RESTART_CARD_WARNING,
  RESTART_NOW,
  RESTART_NOW_SAYS,
  RESTART_WAIT,
  RESTART_WAIT_SAYS,
  RESTART_WAIT_SESSION,
} from "../../../src/restart-words.ts";
import type { BotVersion } from "../../host-interface.ts";
import { Button } from "../shared/components/button.tsx";
import { WithCommand } from "../shared/components/with-command.tsx";
import { botName, byName, channelName, shownBot } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { linkWarning } from "../updates/together.ts";
import {
  botNotes,
  cardNotes,
  RELAY_BY_HAND,
  TERMINAL_SENTENCE,
  updateCall,
} from "../updates/view.ts";
import { updateBot } from "./source.ts";

/** The words of a bot that cannot be updated here, with the command as code. */
const TerminalSentence = () => <WithCommand sentence={TERMINAL_SENTENCE} />;

/**
 * The question a press of Update found to ask (#632), with the running work: a row per thread of every channel, and the three
 * answers. Nothing while there is none. The two that restart are off while the bot is not connected.
 */
export function RestartQuestion(props: { bot: BotVersion; name: string; known: ReadingState }) {
  const { bot, known } = props;
  const { question } = bot;
  if (question === undefined) return null;
  const name = shownInProse(props.name);
  const unsent = notSentWords(question.unsent ?? 0);
  const answer = (restart: "now" | "wait" | "cancel", label: string, says: string) => (
    <Button
      aria-label={`${label}: ${name}`}
      title={says}
      disabled={restart !== "cancel" && bot.old}
      onClick={() => updateBot(bot.bot, restart)}
    >
      {label}
    </Button>
  );
  return (
    <div data-value="restart-question">
      <p className="pd-devices-title">{RESTART_CARD}</p>
      {question.rows.map((row) => (
        <p key={`${row.channel} ${row.thread}`} className="pd-devices-muted">
          {channelName(row.channel, known)}, {shownInProse(row.title || RESTART_WAIT_SESSION)}:{" "}
          {row.hold}
          {row.call !== undefined && (
            <>
              <br />
              <code className="pd-devices-command">{shownInProse(row.call)}</code>
            </>
          )}
        </p>
      ))}
      {question.more !== undefined && (
        <p className="pd-devices-muted">{moreWords(question.more)}</p>
      )}
      <p className="pd-devices-muted">{RESTART_CARD_WARNING}</p>
      {unsent !== null && <p className="pd-devices-muted">{unsent}</p>}
      <div className="pd-settings-actions">
        {answer("now", RESTART_NOW, RESTART_NOW_SAYS)}
        {answer("wait", RESTART_WAIT, RESTART_WAIT_SAYS)}
        {answer("cancel", RESTART_CANCEL, RESTART_CANCEL_SAYS)}
      </div>
    </div>
  );
}

/** The Update button of `bot`, off with its reason while something keeps it off; nothing for a bot that has none. */
export function UpdateButton({ bot, name }: { bot: BotVersion; name: string }) {
  const call = updateCall(bot);
  if (call === undefined) return null;
  return (
    <Button
      aria-label={`Update ${shownInProse(name)}`}
      disabled={call.disabled}
      title={call.reason}
      onClick={() => updateBot(bot.bot)}
    >
      {call.label}
    </Button>
  );
}

/**
 * What is said under a bot's version beyond its newer one: the phase, a refusal, a failed check, why it cannot update, and that it is old.
 * On a bot's card in Bots (`card`) a copy that runs a relay is left out here: the card says it in a line of its own.
 */
export function BotNotes({ bot, card = false }: { bot: BotVersion; card?: boolean }) {
  const notes = card ? cardNotes(bot) : botNotes(bot);
  return (
    <>
      {notes.map((note) => (
        <p key={note} className="pd-devices-muted">
          {shownInProse(note)}
        </p>
      ))}
      {!bot.served && !bot.unread && (
        <p className="pd-devices-muted">
          <TerminalSentence />
        </p>
      )}
    </>
  );
}

/** Why the app and the relay cannot work together, in a pane; nothing while they can. */
export function LinkNotice({ warning }: { warning: ReturnType<typeof linkWarning> }) {
  if (warning === undefined) return null;
  return (
    <p className="pd-devices-muted" data-value="link-warning">
      <WithCommand sentence={warning.text} />
    </p>
  );
}

/** The version of the relay this Mac talks to, as the link knows it. */
export const RelayVersion = ({ version }: { version: string }) => (
  <p className="pd-devices-muted" data-value="relay-version">
    Version {version}
  </p>
);

/**
 * One relay service that runs from a bot's copy: its version, the bot's newer one, and that a relay is updated by hand: it has no
 * button. `said`: the pane has named that command already.
 */
export function RelayRow({
  bot,
  relay,
  known,
  said = false,
}: {
  bot: BotVersion;
  relay: BotVersion["relays"][number];
  known: ReadingState;
  said?: boolean;
}) {
  return (
    <div className="pd-settings-card pd-surface">
      <div className="pd-devices-info">
        <div className="pd-devices-title">
          {shownInProse(relay.name)} (on {shownInProse(shownBot(bot.bot, known))})
        </div>
        <p className="pd-devices-muted">
          Version {relay.version}
          {bot.newer !== undefined && `, ${bot.newer} is out`}
        </p>
        {bot.newer !== undefined && !said && (
          <p className="pd-devices-muted">
            <WithCommand sentence={RELAY_BY_HAND} />
          </p>
        )}
      </div>
    </div>
  );
}

/** `bots` in the order of every list of bots (`byName`): About and Relay draw them, and their relays, so. */
export function botsByName(bots: readonly BotVersion[], known: ReadingState): BotVersion[] {
  const named = (bot: BotVersion) => ({ id: bot.bot, name: botName(bot.bot, known) });
  return [...bots].sort((a, b) => byName(named(a), named(b)));
}

export const relaysOf = (bots: readonly BotVersion[]) =>
  bots.flatMap((bot) => bot.relays.map((relay) => ({ bot, relay })));
