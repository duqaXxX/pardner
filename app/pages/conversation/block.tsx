/**
 * One message of the channel with what stands under it: a word's answer, or the
 * note of an unsettled prompt and the thread's summary. A prompt whose session has a title is drawn as that title (`titled.tsx`). A block is memoised on everything it draws, so that a streamed part renders its own
 * block alone: R keeps an unchanged message and thread the same object, and the senders, which are the reading's, are compared by value.
 */
import {
  createContext,
  type MouseEvent,
  memo,
  type PointerEvent,
  Profiler,
  type ProfilerOnRenderCallback,
  useContext,
  useRef,
} from "react";
import { messageOpens, type Openers } from "../panels/viewer/openers.ts";
import type { RevealRequest } from "../shared/column/reveal.ts";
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
import { NotDeleted } from "../shared/rows/not-deleted.ts";
import { OFFLINE_WORDS, type Sender } from "../shared/rows/sender.ts";
import { rowId } from "../shared/rows/thread-rows.ts";
import { type StateSources, StateTag } from "../shared/state/control.tsx";
import type { ThreadPlace } from "../shell/search/thread-place.ts";
import { Answered } from "./answered.tsx";
import { type Senders, sameSenders } from "./model.ts";
import { Summary } from "./summary.tsx";
import { TitledPrompt } from "./titled.tsx";

/** Told of each block that renders, by its message's key. Only React's profiling build calls it, which the app is not built with. */
export const BlockRenders = createContext<ProfilerOnRenderCallback>(() => {});

/** The reading a status is read from and what it is written through. */
export interface BlockState {
  readonly store: ReadingStore;
  readonly sources: StateSources;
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
  /** The name of the removed bot the prompt went to: it ended. */
  removed: string | undefined;
  /** The line of a prompt its bot was too old to read (`updateNote`). */
  update: string | undefined;
  /** The session under the message runs and its bot is offline. */
  away: boolean;
  /** The folder the channel is bound to for the thread's bot. */
  folder: string | undefined;
  /** The day and the time zone its times are written in: either changed, they are written again. */
  today: string;
  files: FileStore;
  /** What the session's state is shown and written through; without it the summary has no status tag. One object, or every block renders again. */
  state?: BlockState | undefined;
  /** What opens a file in the viewer. One object until the device list changes, or every block renders again. */
  opens?: Openers | undefined;
  onOpenThread(thread: { channel: Hex; root: string }): void;
  /**
   * Opens a thread at the row of a task's line, which the list on `Running` offers; without it there is no list. One function for the
   * list's life, or every block renders again.
   */
  onOpenTask?:
    | ((thread: { channel: Hex; root: string }, request: RevealRequest, place: ThreadPlace) => void)
    | undefined;
  /** Shows whole a reply that stands under a typed word. One function for the list's life, or every block renders again. */
  onOpenReply?: ((reply: Reply) => void) | undefined;
}

/**
 * What a click does not open the thread from: the sender's name and avatar (#599), and whatever acts on its own. The rest of the
 * block opens it, the message's text and its empty areas included: a double click on a word opens it on its first click.
 */
const ELSEWHERE = [
  "a",
  "button",
  "[role=link]",
  "img",
  "[popover]",
  ".pd-msg-name",
  ".pd-avatar",
  ".pd-block-word",
  ".pd-state-control",
  ".pd-files",
].join(", ");

/** The pointer moved further than this between its press and the click, in pixels: a drag. */
const DRAG = 4;

/** Where a press began and what was selected then. */
interface Press {
  text: string;
  x: number;
  y: number;
}

/** The click ends a drag: it moved the pointer, or it left a selection that is not the one the press found. */
function dragged(press: Press, event: MouseEvent): boolean {
  if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > DRAG) return true;
  const selection = getSelection();
  return selection !== null && !selection.isCollapsed && selection.toString() !== press.text;
}

const sameBlock = (a: BlockProps, b: BlockProps): boolean =>
  (Object.keys(b) as (keyof BlockProps)[]).every((key) =>
    key === "senders" ? sameSenders(a.senders, b.senders) : Object.is(a[key], b[key]),
  );

export const MessageBlock = memo(function MessageBlock(props: BlockProps) {
  const {
    channel,
    message,
    thread,
    senders,
    joins,
    selected,
    offline,
    removed,
    update,
    away,
    files,
    opens,
  } = props;
  const sender = senders.by.get(message.key) as Sender;
  const word = thread !== undefined && isWord(thread);
  const session = thread !== undefined && showsSummary(thread, message) ? thread : undefined;
  const note = session && unsettledNote(session, refOf(message));
  const refused = useContext(NotDeleted).get(message.key);
  // A thread has a session's title only when its opening message is a prompt this Mac reads: that message is drawn as it.
  const title = session && shownSessionTitle(session);
  const opened = messageOpens(opens, channel, thread?.key, message);
  const openTask = props.onOpenTask;
  const pressed = useRef<Press | undefined>(undefined);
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
      {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: a click on the message is the pointer's way to its thread; the keyboard's is the Summary button */}
      <div
        className="pd-block"
        data-row={message.key}
        data-message={message.key}
        data-joins={joins || undefined}
        data-selected={selected || undefined}
        data-done={props.done || undefined}
        data-opens-thread={session !== undefined || undefined}
        // The pointerup comes before the click, so only a cancel clears the press here; a press that ends in no click is stale, and the
        // click that finds it with `detail` 0 does not compare with it.
        onPointerDown={
          session &&
          ((event: PointerEvent) => {
            pressed.current = {
              text: getSelection()?.toString() ?? "",
              x: event.clientX,
              y: event.clientY,
            };
          })
        }
        onPointerCancel={
          session &&
          (() => {
            pressed.current = undefined;
          })
        }
        onClick={
          session &&
          ((event: MouseEvent) => {
            const press = pressed.current;
            pressed.current = undefined;
            if ((event.target as Element).closest(ELSEWHERE)) return;
            // A click with no pointer behind it (`detail` 0: a script, an assistive technology) has no press to be compared with.
            if (press && event.detail > 0 && dragged(press, event)) return;
            props.onOpenThread({ channel, root: session.key });
          })
        }
      >
        <MessageRow
          message={message}
          name={sender.name}
          markName={sender.markName}
          pictures={sender.pictures}
          bot={sender.bot}
          description={sender.description}
          mention={sender.mention}
          joins={joins}
          tinted={selected}
          refused={refused}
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
            removed !== undefined ? (
              <>
                <bdi>{removed}</bdi> was removed
              </>
            ) : update !== undefined ? (
              update
            ) : offline !== undefined ? (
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
                folder={props.folder}
                onOpen={() => props.onOpenThread({ channel, root: session.key })}
                onTask={
                  openTask &&
                  ((line) => {
                    const row = rowId(line);
                    openTask(
                      { channel, root: session.key },
                      { channel, root: row },
                      { row, exact: false },
                    );
                  })
                }
              />
              {props.state && isSession(session) && (
                <StateTag
                  store={props.state.store}
                  sources={props.state.sources}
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
