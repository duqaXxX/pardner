/**
 * A message as a channel and a thread draw it: its sender's
 * mark, name and time, then its text, read as Markdown whoever wrote it. The holder gives what the reading says of the sender, so that it
 * can keep a row until one of them changes. Every name and text reaches the page as a React child or an attribute value.
 */
import { type ReactNode, useId } from "react";
import { Avatar } from "../avatar.tsx";
import { showsFiles } from "../files/rules.ts";
import { Lock } from "../icons.tsx";
import { Runs } from "../markdown/inline.tsx";
import { styled } from "../markdown/spans.ts";
import { Markdown } from "../markdown/view.tsx";
import { refKey } from "../reading/ids.ts";
import type { Message } from "../reading/message.ts";
import { time as clock, dateTime, shownText, unreadableWords, worked } from "../reading/naming.ts";
import { type AnswerGroup, needsNewer, shownOf } from "../reading/thread.ts";
import { TEXT_CUT } from "../sentences.ts";
import { cardText, WhoCard, WhoMark } from "./who-card.tsx";
import "./message.css";

export interface BlockProps {
  name: string;
  /** The name bare, which the mark takes its initial from. */
  markName: string;
  pictures?: readonly Uint8Array[] | undefined;
  bot: boolean;
  /** The description the owner gave this bot: with one, its mark and its name open its card. */
  description?: string | undefined;
  /** Milliseconds since the epoch; none where it is not known, and none is written. */
  time?: number | undefined;
  /** The length of the work this bot's reply ended. */
  duration?: string | undefined;
  /** It stands under the head above, of the same author: no mark, name or time. */
  joins?: boolean | undefined;
  /** As a thread's column draws it: a mark of 32, and `Bot` beside a bot's name. */
  thread?: boolean | undefined;
  /** What stands after the column, at the block's end. */
  aside?: ReactNode;
  children: ReactNode;
}

/** A sender's mark beside a column that starts with its name and time. */
export function Block(props: BlockProps) {
  const { name, markName, pictures, bot, description, time, duration } = props;
  const { joins, thread, aside, children } = props;
  const id = useId();
  const card = joins ? undefined : cardText(bot, description);
  const mark = <Avatar name={markName} pictures={pictures} bot={bot} size={thread ? 32 : 36} />;
  return (
    <div className={thread ? "pd-msg pd-msg-thread" : "pd-msg"}>
      <div className="pd-msg-mark">
        {!joins &&
          (card === undefined ? (
            mark
          ) : (
            // The name beside it is the keyboard's way to the same card.
            <WhoMark id={id}>{mark}</WhoMark>
          ))}
      </div>
      <div className="pd-msg-column">
        {!joins && (
          <div className="pd-msg-head">
            {card === undefined ? (
              <bdi className="pd-msg-name">{name}</bdi>
            ) : (
              <button type="button" className="pd-who pd-msg-name" popoverTarget={id}>
                <bdi>{name}</bdi>
              </button>
            )}
            {thread && bot && <span className="pd-bot-badge">Bot</span>}
            {time !== undefined && (
              <span className="pd-msg-time" title={dateTime(time)}>
                {clock(time)}
                {duration !== undefined && ` · ${worked(duration)}`}
              </span>
            )}
          </div>
        )}
        {children}
      </div>
      {aside}
      {card !== undefined && (
        <WhoCard id={id} name={name} markName={markName} pictures={pictures} description={card} />
      )}
    </div>
  );
}

/** A lock before the words of what this device cannot open. */
const Unreadable = ({ words }: { words: string }) => (
  <div className="pd-msg-unreadable">
    <Lock size={13} />
    <span>{words}</span>
  </div>
);

export interface MessageRowProps extends Omit<BlockProps, "time" | "children"> {
  message: Message;
  /** The `@name` a prompt opens with (`mention` of the naming). */
  mention?: string | undefined;
  /** The line under the body: `Queued`, or that the bot is offline. */
  note?: ReactNode;
  /** Why a deletion of it was refused, under the note. */
  refused?: string | undefined;
  /** It stands on the selected band, where a code span is drawn on `surface`. */
  tinted?: boolean | undefined;
  /** The message's files, drawn where a message has files to show: under a person's words, or in place of a file's. */
  files?: ReactNode;
  /** What stands in place of the body and its files. */
  instead?: ReactNode;
}

/** The body of `message`: Markdown for a person and for a bot's text, code spans alone for a bot's other bodies. */
function words(message: Message, bot: boolean, mention: string | undefined): ReactNode {
  const text = shownText(message);
  const { is } = message.body;
  if (is === "unreadable") return <Unreadable words={text} />;
  // An edit of the text is another text: the blocks the owner opened are named by its length too.
  const foldKey = `${message.key}:${text.length}`;
  if (!bot)
    return (
      <Markdown
        text={text}
        foldKey={foldKey}
        lead={mention === undefined ? undefined : <span className="pd-mention">{mention}</span>}
      />
    );
  if (is !== "text")
    return (
      <div className="pd-md pd-md-plain">
        <Runs inlines={styled(text)} links={[]} />
      </div>
    );
  return <Markdown text={text} foldKey={foldKey} />;
}

/** A message's body: its words, or its file, and a person's files under the words. */
export function MessageBody({
  message,
  bot,
  mention,
  tinted,
  files,
}: Pick<MessageRowProps, "message" | "bot" | "mention" | "tinted" | "files">) {
  return (
    <>
      <div className={`pd-msg-body${tinted ? " pd-msg-tinted" : ""}`}>
        {message.body.is === "file" ? files : words(message, bot, mention)}
      </div>
      {showsFiles(message.body, message.files, bot) && files}
    </>
  );
}

/** One message in its block. */
export function MessageRow(props: MessageRowProps) {
  const { message, mention, note, refused, tinted, files, instead, ...head } = props;
  return (
    <Block {...head} time={message.time}>
      {instead ?? (
        <MessageBody
          message={message}
          bot={head.bot}
          mention={mention}
          tinted={tinted}
          files={files}
        />
      )}
      {note !== undefined && <Note>{note}</Note>}
      {refused !== undefined && <Note>{refused}</Note>}
    </Block>
  );
}

/** Messages this device cannot open: one is a message as any other, `message` being the first; more are one counted line on the text's column. */
export function UnreadableRow({ count, ...row }: MessageRowProps & { count: number }) {
  if (count === 1) return <MessageRow {...row} />;
  return (
    <div className="pd-msg-run">
      <Unreadable words={unreadableWords(count, needsNewer(row.message))} />
      {row.refused !== undefined && <Note>{row.refused}</Note>}
    </div>
  );
}

/** A segment of a bot's answer, with no head of its own. */
export function AnswerSegment({
  answer,
  refused,
}: {
  answer: AnswerGroup;
  /** Why a deletion of it was refused: on one segment of an answer alone. */
  refused?: string | undefined;
}) {
  return (
    <div className="pd-msg-body">
      {/* Every segment of one answer has the same `ref`: its place tells them apart. No length, so that a block opened
          while the answer streams stays open. */}
      <Markdown
        text={shownOf(answer)}
        foldKey={`${refKey(answer.ref)}@${answer.position}.${answer.at}`}
      />
      {answer.cut && <Note>{TEXT_CUT}</Note>}
      {refused !== undefined && <Note>{refused}</Note>}
    </div>
  );
}

/** A small muted line: a prompt's state, a turn's length, a scheduled run. */
export function Note({ children }: { children: ReactNode }) {
  return <div className="pd-note">{children}</div>;
}
