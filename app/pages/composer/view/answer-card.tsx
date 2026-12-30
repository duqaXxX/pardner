/**
 * The card above the composer that holds the answer of a word the owner reads alone (`isAnswerWord`): the line typed, the bot, and
 * the markdown the channel would have shown. It is drawn from the request's own state, so it says it waits while the bot has not
 * answered. Closing it leaves nothing.
 */
import { useSyncExternalStore } from "react";
import { panelStatus, waitingWords } from "../../panels/exchange/exchange.ts";
import { Markdown } from "../../shared/markdown/view.tsx";
import { Notice } from "./card.tsx";
import type { AnswerCardProps } from "./controller.ts";

const UPDATE_THE_BOT = "Update the bot to see this answer here.";

export function AnswerCard({ answer, bot, onClose }: AnswerCardProps) {
  const { panel, line } = answer;
  const state = useSyncExternalStore(panel.subscribe, panel.snapshot);
  const { value } = state;
  return (
    <section className="pd-composer-answer" aria-label={`Answer to ${line}`}>
      <Notice label="Close answer" onClose={onClose}>
        <p className="pd-one-line">
          <code>{line}</code> <span className="pd-composer-answer-bot">{bot}</span>
        </p>
      </Notice>
      <div className="pd-composer-answer-body scroll" role="status">
        {value !== undefined ? (
          <Markdown text={value} />
        ) : (
          // With nothing asked yet (the bot's profile is not read), the card waits too.
          <p className="pd-composer-line">
            {panelStatus(state, bot, UPDATE_THE_BOT)?.words ?? waitingWords(bot)}
          </p>
        )}
      </div>
    </section>
  );
}
