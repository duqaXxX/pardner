/**
 * The thread panel's head: the session's title, the tag of its status, the note's `ⓘ` and the
 * `…` menu of the thread (`Status`, `Detach` in the main window, `Attach` in the thread's own, the deletion where it is offered), popped through
 * the host, the button that closes it (a thread's own window has none), and the session's data under them. With a panel to switch to, the title and the data are
 * the lines under the right column's selector. The title and the line are the bot's text: they reach the page as React children and
 * attribute values.
 */
import { type ReactNode, useSyncExternalStore } from "react";
import type { Attention, HostApi, MenuItem } from "../../host-interface.ts";
import { PanelHead } from "../panels/column/head.tsx";
import { Button } from "../shared/components/button.tsx";
import { Dot } from "../shared/components/dot.tsx";
import type { Ask } from "../shared/deletion/ask.ts";
import { offerForThread } from "../shared/deletion/offer.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { shownSessionTitle } from "../shared/reading/naming.ts";
import type { BotProfile } from "../shared/reading/reading.ts";
import { DEFAULT_WORD } from "../shared/reading/session-settings.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { isSession, type Thread } from "../shared/reading/thread.ts";
import { StateTag, threadStatus } from "../shared/state/control.tsx";
import {
  type Fact,
  type SessionFacts,
  sessionFacts,
  sessionLine,
} from "../shared/usage/session-facts.ts";
import { THREAD_LABEL } from "../shell/search/words.ts";
import { Ellipsis } from "../sidebar/icons.tsx";
import { menuPoint } from "../sidebar/keys.ts";
import {
  NoteButton,
  NotePopover,
  type NoteSources,
  usePopoverNames,
  useThreadNote,
} from "./note.tsx";
import "../shared/usage/fact-values.css";
import "./head.css";

/** What the head's menu needs of the window; the column's menus give the same. */
export interface HeadMenus {
  readonly host: Pick<HostApi, "popMenu">;
  /** The person's devices as they are when asked, whose messages the person deletes. */
  devices(): ReadonlySet<Hex>;
  /** Opens the question of a deletion. */
  onDelete(ask: Ask): void;
}

/** A part of the session's line, each kind drawn its own way; `right` starts the row's right side. */
function Part({ part, right }: { part: Fact; right: true | undefined }) {
  const value = ["mark", "model", "advisor", "effort"].includes(part.is);
  // A value is drawn as the channel's header draws its own.
  const look = {
    className: `pd-session-${part.is}${value ? " pd-fact-value" : ""}`,
    "data-right": right,
  };
  switch (part.is) {
    case "branch":
      return (
        <span {...look}>
          {part.name}
          {part.name !== "" && " "}
          <span className="pd-session-added">+{part.added}</span>{" "}
          <span className="pd-session-removed">−{part.removed}</span>
        </span>
      );
    case "context": {
      const full = Math.max(0, Math.min(part.percent, 100));
      return (
        <span {...look} role="img" aria-label={`${part.percent} percent of context used`}>
          Context {part.percent}%
          <span className="pd-session-bar">
            <span className="pd-session-fill" style={{ width: `${full}%` }} />
          </span>
        </span>
      );
    }
    default:
      return <span {...look}>{part.text}</span>;
  }
}

/** The session's data on one line, in the order the bot wrote them; the whole line is its tooltip. */
function SessionRow({ parts, text, firstRight }: SessionFacts) {
  return (
    <div className="pd-session" title={text}>
      {parts.map((part, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts are known by their place in the line
        <Part key={at} part={part} right={at === firstRight || undefined} />
      ))}
    </div>
  );
}

/** What a thread's session data says: mode, model, effort, branch, context; undefined when the bot sent none. */
export function sessionData(
  thread: Thread,
  profile: BotProfile | undefined,
): SessionFacts | undefined {
  const line = sessionLine(thread.session, thread.costUsage, profile);
  // The advisor the thread runs with, by the name of the bot's list; none when its newest settings name none.
  const stored = thread.settings?.choice.advisor;
  const advisor = stored && (profile?.models.find((m) => m.value === stored)?.name ?? stored);
  const { settings } = thread;
  const marked =
    settings !== undefined &&
    (settings.choice.mode !== "normal" ||
      settings.runs !== undefined ||
      settings.choice.model !== DEFAULT_WORD ||
      settings.choice.effort !== DEFAULT_WORD);
  if (line === undefined && advisor === undefined && !marked) return undefined;
  const facts = sessionFacts(line, advisor, settings, !thread.settingsBehind, profile?.models);
  // A line of an `advisor` part alone, with no advisor in the settings, has nothing left to draw.
  return facts.parts.length > 0 ? facts : undefined;
}

/** The session's data line under a thread's title; none when the bot sent none. */
export function SessionData({
  thread,
  profile,
}: {
  thread: Thread;
  profile: BotProfile | undefined;
}) {
  const facts = sessionData(thread, profile);
  return facts ? <SessionRow {...facts} /> : null;
}

/**
 * The entries of the `…` menu of the thread `key` as it is when called, none when it has nothing to offer, and what a chosen
 * one does.
 */
export function threadMenu({
  store,
  channel,
  thread: key,
  menus,
  notes,
  onDetach,
  onAttach,
}: {
  store: ReadingStore;
  channel: Hex;
  thread: string;
  menus: Pick<HeadMenus, "devices" | "onDelete">;
  notes: NoteSources;
  onDetach?: (() => void) | undefined;
  onAttach?: (() => void) | undefined;
}): { items: MenuItem[]; choose(choice: string | null): void } {
  const held = () => store.snapshot().reading.channels.get(channel)?.threads.get(key);
  const statuses = threadStatus(store, notes);
  const thread = held();
  const offered = thread && offerForThread(thread, menus.devices());
  const status = statuses.entry(channel, key);
  return {
    items: [
      ...(status ? [status] : []),
      ...(onDetach ? [{ is: "item" as const, id: "detach", label: "Detach" }] : []),
      ...(onAttach ? [{ is: "item" as const, id: "attach", label: "Attach" }] : []),
      ...(offered ? [{ is: "item" as const, id: "delete", label: offered.title }] : []),
    ],
    choose(choice) {
      if (statuses.pick(channel, key, choice)) return;
      if (choice === "detach") return onDetach?.();
      if (choice === "attach") return onAttach?.();
      // The thread as it is held when the choice is made, not when the menu opened.
      const now = choice === "delete" ? held() : undefined;
      const offer = now && offerForThread(now, menus.devices());
      if (offer) menus.onDelete(offer.ask);
    },
  };
}

/** The head of the column of one thread: its title, its note, its actions, close, and the session's data when the bot sent them. */
export function ThreadHead({
  store,
  channel,
  thread: key,
  menus,
  notes,
  onClose,
  closeLabel = "Close the thread",
  goTo,
  onDetach,
  onAttach,
  selector,
  search,
  caption,
  attention,
  grip,
  agent,
}: {
  store: ReadingStore;
  channel: Hex;
  /** The key of the thread's opening message. */
  thread: string;
  menus: HeadMenus;
  /** What the thread's note and state are written through. */
  notes: NoteSources;
  /** The button that closes the panel; a thread's own window, which its title bar closes, has none. */
  onClose?: (() => void) | undefined;
  /** The close button's name where it closes more than the thread, as in the viewer's card. */
  closeLabel?: string | undefined;
  /** The sessions board's panel names the thread's channel, which may not be the one shown: the button leaves the board for it. */
  goTo?: { name: string; onGo(): void };
  /** The menu's `Detach`, which gives the thread a window of its own (#115): the main window's alone, whose menu then always shows. */
  onDetach?: (() => void) | undefined;
  /** The menu's `Attach`, which puts the thread back in the main window: a thread's own window's alone, whose menu then always shows. */
  onAttach?: (() => void) | undefined;
  /** The right column's selector, with a panel to switch to. */
  selector?: ReactNode;
  /** The thread's own search (design 2.6): its magnifier stands before the other actions of the Thread tab, pressed while the search's row is open. */
  search?: { open: boolean; onSearch(): void };
  /** The channel and bot, a lighter line after the title: a thread's own window names them, which its title bar no longer does. */
  caption?: string | undefined;
  /** A dot before the title, where the window's own title no longer shows the mark: the thread waits for the owner, or holds a reply not read. */
  attention?: Attention | undefined;
  /** What the window drags the thread by, before the title: given by a thread's own window alone, which has no strip while it holds one thread. */
  grip?: ReactNode;
  /** While an agent is shown in the thread's place: its title and data line, drawn in place of the thread's title and session line. */
  agent?: { title: ReactNode; data: ReactNode } | undefined;
}) {
  const held = () => store.snapshot().reading.channels.get(channel)?.threads.get(key);
  const thread = useSyncExternalStore(store.subscribe, held);
  const profile = useSyncExternalStore(store.subscribe, () => {
    const bot = held()?.bot;
    return bot === undefined ? undefined : store.snapshot().reading.profiles.get(bot);
  });
  const note = useThreadNote(store, notes, channel, key);
  const popover = usePopoverNames();
  if (!thread) return null;
  const title = shownSessionTitle(thread);
  // A note is written on a thread whose opening message is held, and never over one that did not read here: a field open when it locks stays.
  const notable = thread.root !== undefined && (!note.view?.locked || note.open?.is === "edit");
  const menu = () => threadMenu({ store, channel, thread: key, menus, notes, onDetach, onAttach });
  /** `at` for a menu asked from the keyboard, which the pointer may be nowhere near; without one it opens at the pointer. */
  const actions = async (at?: { x: number; y: number }) => {
    const { items, choose } = menu();
    choose(await menus.host.popMenu({ items, ...(at && { at }) }).catch(() => null));
  };
  const heading = agent
    ? agent.title
    : title !== undefined && (
        <h2 className="pd-thread-title">
          <bdi>{title}</bdi>
        </h2>
      );
  const session = thread.root !== undefined && isSession(thread);
  // Beside a shown agent's title the thread's status word would read as the agent's: the tag then only says `Not saved.`.
  const state = session && (
    <StateTag store={store} sources={notes} channel={channel} thread={key} status={!agent} />
  );
  const buttons = (
    <>
      {goTo && (
        <button type="button" className="pd-thread-go" onClick={goTo.onGo}>
          Go to <bdi>{goTo.name}</bdi>
        </button>
      )}
      {search && (
        <Button
          kind="icon"
          aria-label={THREAD_LABEL}
          title={THREAD_LABEL}
          aria-pressed={search.open}
          onClick={search.onSearch}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path
              d="M2.3 7a4.7 4.7 0 1 0 9.4 0 4.7 4.7 0 1 0-9.4 0M10.4 10.4 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </Button>
      )}
      {selector === undefined && state}
      {notable && <NoteButton target={popover.id} anchor={popover.anchor} note={note} />}
      {menu().items.length > 0 && (
        <Button
          kind="icon"
          aria-label="Thread actions"
          aria-haspopup="menu"
          onClick={(event) =>
            void actions(event.detail === 0 ? menuPoint(event.currentTarget) : undefined)
          }
        >
          <Ellipsis side={16} />
        </Button>
      )}
      {thread.root !== undefined && (
        <NotePopover id={popover.id} anchor={popover.anchor} note={note} />
      )}
    </>
  );
  const data = agent ? agent.data : <SessionData thread={thread} profile={profile} />;
  if (selector !== undefined)
    return (
      <PanelHead className="pd-thread-head" selector={selector} actions={buttons} onClose={onClose}>
        {/* The selector's row has no room for the state at the least width: it ends the title's line. */}
        {state ? (
          <div className="pd-thread-title-line">
            {heading}
            {state}
          </div>
        ) : (
          heading
        )}
        {data}
      </PanelHead>
    );
  return (
    <div className="pd-thread-head">
      <div className="pd-thread-title-row">
        {grip}
        {/* An agent's view marks the way back and says of a wait itself. */}
        {attention !== undefined && !agent && (
          <Dot waiting={attention === "waiting"} label="Needs your attention" />
        )}
        {heading}
        {caption && (
          <span className="pd-thread-caption">
            <bdi>{caption}</bdi>
          </span>
        )}
        <div className="pd-thread-buttons">
          {buttons}
          {onClose && (
            <Button kind="icon" aria-label={closeLabel} title={closeLabel} onClick={onClose}>
              <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                <path d="M3 3l10 10M13 3 3 13" stroke="currentColor" strokeWidth="1.8" />
              </svg>
            </Button>
          )}
        </div>
      </div>
      {data}
    </div>
  );
}
