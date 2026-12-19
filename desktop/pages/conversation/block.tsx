/**
 * One message of the channel with what stands under it: a word's answer, or the
 * note of an unsettled prompt and the thread's summary. A prompt whose session has a title is drawn as that title (`titled.tsx`). A block is memoised on everything it draws, so that a streamed part renders its own
 * block alone: R keeps an unchanged message and thread the same object, and the senders, which are the reading's, are compared by value.
 */
import { createContext, memo, Profiler, type ProfilerOnRenderCallback, useContext } from "react";
import type { HostApi } from "../../host-interface.ts";
import { messageOpens, type Openers } from "../panels/viewer/openers.ts";
import { messageFiles } from "../shared/files/files.tsx";
import type { FileStore } from "../shared/files/store.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { type Message, refOf } from "../shared/reading/message.ts";
import { shownSessionTitle } from "../shared/reading/naming.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import {
  isSession,
  isWord,
  showsSummary,
  type Thread,
  unsettledNote,
} from "../shared/reading/thread.ts";
import type { Reply } from "../shared/rows/line.ts";
import { MessageBody, MessageRow, Note } from "../shared/rows/message.tsx";
import { OFFLINE_WORDS, type Sender } from "../shared/rows/sender.ts";
import { StateControl, type StateSources } from "../shared/state/control.tsx";
import { Answered } from "./answered.tsx";
import { type Senders, sameSenders } from "./model.ts";
import { Summary } from "./summary.tsx";
import { TitledPrompt } from "./titled.tsx";

/** Told of each block that renders, by its message's key. Only React's profiling build calls it, which the app is not built with. */
export const BlockRenders = createContext<ProfilerOnRenderCallback>(() => {});

/** The reading a state is read from, what it is written through and what pops its menu. */
export interface BlockState {
  readonly store: ReadingStore;
  readonly sources: StateSources;
  readonly menu: Pick<HostApi, "popMenu">;
}

export interface BlockProps {
  channel: Hex;
  message: Message;
  thread: Thread | undefined;
  senders: Senders;
  joins: boolean;
  /** The message's thread is the open one. */
  selected: boolean;
  /** The session under the message is marked `Done`: it is drawn dimmed. */
  done?: boolean | undefined;
  queued: boolean;
  /** The session under the message has a reply not read. */
  unread: boolean;
  /** The name of the bot whose offline line stands under the prompt. */
  offline: string | undefined;
  /** The session under the message runs and its bot is offline. */
  away: boolean;
  /** The folder the channel is bound to for the thread's bot. */
  folder: string | undefined;
  /** The day and the time zone its times are written in: either changed, they are written again. */
  today: string;
  files: FileStore;
  /** What the session's state is shown and written through; without it the summary has no state control. One object, or every block renders again. */
  state?: BlockState | undefined;
  /** What opens a file in the viewer. One object until the device list changes, or every block renders again. */
  opens?: Openers | undefined;
  onOpenThread(thread: { channel: Hex; root: string }): void;
  /** Shows whole a reply that stands under a typed word. One function for the list's life, or every block renders again. */
  onOpenReply?: ((reply: Reply) => void) | undefined;
}

const sameBlock = (a: BlockProps, b: BlockProps): boolean =>
  (Object.keys(b) as (keyof BlockProps)[]).every((key) =>
    key === "senders" ? sameSenders(a.senders, b.senders) : Object.is(a[key], b[key]),
  );

export const MessageBlock = memo(function MessageBlock(props: BlockProps) {
  const { channel, message, thread, senders, joins, selected, offline, away, files, opens } = props;
  const sender = senders.by.get(message.key) as Sender;
  const word = thread !== undefined && isWord(thread);
  const session = thread !== undefined && showsSummary(thread, message.kind) ? thread : undefined;
  const note = session && unsettledNote(session, refOf(message));
  // A thread has a session's title only when its opening message is a prompt this Mac reads: that message is drawn as it.
  const title = session && shownSessionTitle(session);
  const opened = messageOpens(opens, channel, thread?.key, message);
  // A file opened from the popover closes it first, or it would stay over the viewer.
  const drawn = (close?: () => void) =>
    messageFiles(message, sender.bot, {
      store: files,
      channel,
      ...opened,
      ...(close &&
        opened.onOpen && {
          onOpen: (file) => {
            close();
            opened.onOpen?.(file);
          },
        }),
    });
  return (
    <Profiler id={message.key} onRender={useContext(BlockRenders)}>
      <div
        className="pd-block"
        data-row={message.key}
        data-message={message.key}
        data-joins={joins || undefined}
        data-selected={selected || undefined}
        data-done={props.done || undefined}
      >
        <MessageRow
          message={message}
          name={sender.name}
          pictures={sender.pictures}
          bot={sender.bot}
          mention={sender.mention}
          joins={joins}
          tinted={selected}
          files={title === undefined ? drawn() : undefined}
          instead={
            title === undefined ? undefined : (
              <TitledPrompt
                title={title}
                message={message}
                bot={sender.bot}
                mention={sender.mention}
                tinted={selected}
              >
                {(close) => (
                  <MessageBody
                    message={message}
                    bot={sender.bot}
                    mention={sender.mention}
                    files={drawn(close)}
                  />
                )}
              </TitledPrompt>
            )
          }
          note={
            offline !== undefined ? (
              <>
                <bdi>{offline}</bdi> {OFFLINE_WORDS}
              </>
            ) : props.queued ? (
              "Queued"
            ) : undefined
          }
        />
        {word && (
          <div className="pd-block-word">
            <Answered
              channel={channel}
              thread={thread}
              prompt={message.key}
              senders={senders}
              folder={props.folder}
              files={files}
              opens={opens}
              onOpenReply={props.onOpenReply}
            />
          </div>
        )}
        {session && (
          // No sign of the bot yet keeps the summary, which opens the thread: a first turn with no text can be reached.
          <div className="pd-block-thread" data-note={note !== undefined || undefined}>
            {note !== undefined && <Note>{note}</Note>}
            <div className="pd-summary-row">
              <Summary
                away={away}
                thread={session}
                bot={senders.session}
                open={selected}
                unread={props.unread}
                onOpen={() => props.onOpenThread({ channel, root: session.key })}
              />
              {props.state && isSession(session) && (
                <StateControl
                  store={props.state.store}
                  sources={props.state.sources}
                  menu={props.state.menu}
                  channel={channel}
                  thread={session.key}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </Profiler>
  );
}, sameBlock);
