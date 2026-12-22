/**
 * What About, Bots and Relay draw of the versions in common (versions and updates design, unit 2): a bot's Update button with the
 * reason it is off, the line of an update that runs, and the relays a bot lists. What is offered, and when, is `updates/view.ts`'s.
 */
import type { BotVersion } from "../../host-interface.ts";
import { Button } from "../shared/components/button.tsx";
import { shownInProse } from "../shared/markdown/marks.ts";
import { botName } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import {
  botNotes,
  cardNotes,
  RELAY_BY_HAND,
  TERMINAL_SENTENCE,
  updateCall,
  versionWord,
} from "../updates/view.ts";
import { updateBot } from "./source.ts";

/** A sentence of ours with one command in backticks, drawn with the command as code. */
export function WithCommand({ sentence }: { sentence: string }) {
  const [before, command, after] = sentence.split("`");
  return (
    <>
      {before}
      <code className="pd-devices-command">{command}</code>
      {after}
    </>
  );
}

/** The words of a bot that cannot be updated here, with the command as code. */
export const TerminalSentence = () => <WithCommand sentence={TERMINAL_SENTENCE} />;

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

/** One relay service that runs from a bot's copy: its version, the bot's newer one, and that a relay is updated by hand: it has no button. */
export function RelayRow({
  bot,
  relay,
  known,
}: {
  bot: BotVersion;
  relay: BotVersion["relays"][number];
  known: ReadingState;
}) {
  return (
    <div className="pd-settings-card">
      <div className="pd-devices-info">
        <div className="pd-devices-title">
          {shownInProse(relay.name)} (on {shownInProse(botName(bot.bot, known))})
        </div>
        <p className="pd-devices-muted">
          Version {relay.version}
          {bot.newer !== undefined && `, ${bot.newer} is out`}
        </p>
        {bot.newer !== undefined && (
          <p className="pd-devices-muted">
            <WithCommand sentence={RELAY_BY_HAND} />
          </p>
        )}
      </div>
    </div>
  );
}

export const relaysOf = (bots: readonly BotVersion[]) =>
  bots.flatMap((bot) => bot.relays.map((relay) => ({ bot, relay })));

export { versionWord };
