/**
 * The question before a restart (design of 2026-12-22, #632, section 2): `Restart now`, `Wait`
 * (`Keep waiting` once a stop is under way) or `Cancel`, as a question card in the thread of the
 * message that asked the restart. It is a request of `Approvals` that no agent asked, so every app
 * draws it and answers it as an agent's question. One card at a time.
 */
import type { Question } from "../../agent/seam.ts";
import type { MessageId, RestartChoice, ThreadRef } from "../../chat/seam.ts";
import { errorName } from "../../values.ts";
import { type Decision, keepAnswersOn } from "../requests.ts";
import * as texts from "../texts.ts";
import { fill } from "../texts.ts";
import { type FlowDeps, logger, RESTART_WAIT_ROWS, type Talk } from "./talk.ts";

export interface RestartQuestion {
  /**
   * Puts the card under `ref`, in place of one still open, and resolves once it is posted: the
   * answer is not waited for. It offers `Keep waiting` in place of `Wait` and `Cancel` when the
   * daemon drains or `stopAsked` says that a restart was asked of it, both read as the card is
   * opened. `chosen` runs when the owner picks `Restart now`, or `Wait`. False once no card can be
   * put (`close`).
   */
  ask(
    ref: ThreadRef,
    stopAsked: () => boolean,
    chosen: (choice: RestartChoice) => Promise<void>,
  ): Promise<boolean>;
  /** Removes the open card: a stop began another way. Never throws. */
  withdraw(): Promise<void>;
  /**
   * `withdraw`, and no card is put from here on: the chat is about to stop. A card still being
   * posted is removed before this resolves.
   */
  close(): Promise<void>;
}

interface Card {
  readonly approvalId: string;
  readonly ref: ThreadRef;
  /** The message that shows the card, once posted. */
  message: MessageId | null;
  /** Replaced or withdrawn: its message goes, whenever it is known. */
  gone: boolean;
}

const NOW = { label: texts.RESTART_NOW, description: texts.RESTART_NOW_SAYS, preview: null };
const WAIT = { label: texts.RESTART_WAIT, description: texts.RESTART_WAIT_SAYS, preview: null };
const KEEP_WAITING = { ...WAIT, label: texts.RESTART_KEEP_WAITING };
const CANCEL = {
  label: texts.RESTART_CANCEL,
  description: texts.RESTART_CANCEL_SAYS,
  preview: null,
};

/** The one card of the question before a restart, over `deps` (design of 2026-12-22, #632, section 2). */
export function restartQuestion(deps: FlowDeps, talk: Talk): RestartQuestion {
  const { approvals, sessions, state } = deps;
  let open: Card | null = null;
  let closed = false;
  /** The cards on their way to the chat, which `close` waits for. */
  const posting = new Set<Promise<void>>();

  /** The card's text: the work of this channel by name, the rest counted, and what a restart costs. */
  async function cardText(channel: string): Promise<string> {
    const work = await talk.restartWork(channel, RESTART_WAIT_ROWS);
    const lines = work.rows.flatMap((row) => [
      fill(texts.RESTART_CARD_ROW, {
        title: row.title || texts.RESTART_WAIT_SESSION,
        hold: row.hold,
      }),
      ...(row.call === undefined ? [] : [fill(texts.RESTART_CARD_CALL, { call: row.call })]),
    ]);
    if (work.more > 0) lines.push(texts.moreWords(work.more));
    if (work.elsewhere > 0) {
      lines.push(fill(texts.RESTART_WAITS_ELSEWHERE, { count: work.elsewhere }));
    }
    lines.push(texts.RESTART_CARD_WARNING);
    const unsent = texts.notSentWords(sessions.unsentCount());
    if (unsent !== null) lines.push(unsent);
    return lines.join("\n");
  }

  /** Keeps the card for the next start to withdraw, should the process end with it open. */
  function record(ref: ThreadRef, message: MessageId): void {
    try {
      state.setRestartCard({ channel: ref.channel, thread: ref.thread, message });
    } catch (error) {
      logger.warning(`could not record the restart card in ${ref.channel}: ${errorName(error)}`);
    }
  }

  /** The card needs no withdrawal at a start from here on. */
  function forget(message: MessageId): void {
    try {
      state.clearRestartCard(message);
    } catch (error) {
      logger.warning(`could not forget the restart card: ${errorName(error)}`);
    }
  }

  /** Takes the card's message out of the chat; one the chat keeps stays for the next start. */
  async function remove(ref: ThreadRef, message: MessageId | null): Promise<void> {
    if (message === null || talk.stopped) return;
    if (await talk.thread(ref).withdraw(message)) forget(message);
  }

  // (sync) up to the removal: an answer to the card is refused from the call on.
  async function withdraw(): Promise<void> {
    const card = open;
    if (card === null) return;
    open = null;
    card.gone = true;
    approvals.giveUp(card.approvalId);
    try {
      await remove(card.ref, card.message);
    } catch (error) {
      logger.warning(
        `could not remove the restart card in ${card.ref.channel}: ${errorName(error)}`,
      );
    }
  }

  /** Posts `card` once `replaced` is gone; one replaced or withdrawn meanwhile is removed again. */
  async function post(card: Card, question: Question, replaced: Promise<void>): Promise<void> {
    await replaced;
    let message: MessageId;
    try {
      message = await talk.thread(card.ref).ask(
        card.approvalId,
        {
          type: "question",
          callId: null,
          toolName: "",
          title: null,
          questions: [question],
        },
        texts.RESTART_CARD,
      );
    } catch (error) {
      approvals.discard(card.approvalId);
      if (open === card) open = null;
      throw error;
    }
    card.message = message;
    const waits = approvals.posted(card.approvalId, message);
    // (sync) Recorded unless a newer card has taken its place, or the owner's answer came first and
    // its flow has the card; `remove` forgets it once gone.
    if ((waits || card.gone) && (open === card || open === null)) record(card.ref, message);
    // Replaced or withdrawn while it was posted.
    if (card.gone) await remove(card.ref, message);
  }

  /** Waits for the owner, keeps the answer on the card and hands the choice on. */
  async function follow(
    card: Card,
    question: Question,
    waiting: boolean,
    decision: Promise<Decision>,
    chosen: (choice: RestartChoice) => Promise<void>,
  ): Promise<void> {
    const decided = await decision;
    if (open === card) open = null;
    const { message } = card;
    if (message === null) return;
    // `Skip` is `Cancel`, and its card is removed, and forgotten, by the flow of the answers.
    if (!("answered" in decided) || !decided.answered) return;
    await keepAnswersOn(talk.thread(card.ref), message, [question], decided.answers, {
      remove: () => remove(card.ref, message),
      forget: () => state.clearRestartCard(message),
      where: card.ref.channel,
    });
    // Anything that is not one of the first two labels is `Cancel`, typed words among it.
    const picked = decided.answers[question.text];
    if (picked === texts.RESTART_NOW) await chosen("now");
    else if (!waiting && picked === texts.RESTART_WAIT) await chosen("wait");
  }

  return {
    async ask(ref, stopAsked, chosen) {
      const text = await cardText(ref.channel);
      if (closed) return false;
      // (sync) What the card offers is read, and the older card given up for this one, with
      // nothing awaited between: a stop asked while the text was read is seen, and a second word
      // finds one of the two cards.
      const waiting = sessions.draining || stopAsked();
      const question: Question = {
        header: "",
        text,
        multiSelect: false,
        options: waiting ? [NOW, KEEP_WAITING] : [NOW, WAIT, CANCEL],
      };
      const replaced = withdraw();
      const [approvalId, pending] = approvals.open(ref.channel, ref.thread, texts.RESTART_CARD, [
        question,
      ]);
      const card: Card = { approvalId, ref, message: null, gone: false };
      open = card;
      const posted = post(card, question, replaced);
      posting.add(posted);
      try {
        await posted;
      } finally {
        posting.delete(posted);
      }
      if (card.gone) return true;
      void talk
        .replyOnFailure(ref, () => follow(card, question, waiting, pending.decision, chosen))
        .catch((error: unknown) => {
          logger.info(`the restart card ended with the chat: ${errorName(error)}`);
        });
      return true;
    },

    withdraw,

    async close() {
      closed = true;
      await Promise.allSettled([withdraw(), ...posting]);
    },
  };
}
