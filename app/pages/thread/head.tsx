/**
 * The thread panel's head (#618, decision 14), in two rows. The first has the session's title, the tag of its status and the buttons:
 * the thread's search, its note, the session details, the views of the main window's column, its Git view, the `…` menu of the thread (`Status`,
 * `Detach` in the main window, `Attach` in the thread's own, the deletion where it is offered), popped through the host, and the button
 * that closes it (a thread's own window has none). Where the first row has no room, `Go to` and the tag take a line of their own under
 * it. The second has the session's data. The title and the line are the bot's text: they
 * reach the page as React children and attribute values.
 */
import { Activity, type KeyboardEventHandler, type ReactNode, useSyncExternalStore } from "react";
import type { WorkGit } from "../../../src/protocol/work-git.ts";
import type { Attention, HostApi, MenuItem, Work } from "../../host-interface.ts";
import { checksDot, gitAccount } from "../panels/git/content.ts";
import { Button } from "../shared/components/button.tsx";
import { CloseButton } from "../shared/components/close-button.tsx";
import { Dot } from "../shared/components/dot.tsx";
import { Terms } from "../shared/components/terms.tsx";
import { ThreadSign } from "../shared/components/thread-sign.tsx";
import type { Ask } from "../shared/deletion/ask.ts";
import { offerForThread } from "../shared/deletion/offer.ts";
import { Ellipsis, GitPanel, Info, Search } from "../shared/icons.tsx";
import { usePopoverNames } from "../shared/popover-names.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { shownSessionTitle } from "../shared/reading/naming.ts";
import type { BotProfile } from "../shared/reading/reading.ts";
import { DEFAULT_WORD } from "../shared/reading/session-settings.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { isSession, type Thread } from "../shared/reading/thread.ts";
import { StateTag, threadStatus } from "../shared/state/control.tsx";
import {
  type Fact,
  headFacts,
  type SessionFacts,
  sessionFacts,
  sessionFolder,
  sessionLine,
} from "../shared/usage/session-facts.ts";
import { THREAD_LABEL } from "../shell/search/words.ts";
import { menuPoint } from "../sidebar/keys.ts";
import { NoteButton, NotePopover, type NoteSources, useThreadNote } from "./note.tsx";
import { HeadTitle, TitleRow } from "./title-row.tsx";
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
          {part.added !== undefined && (
            <>
              {part.name !== "" && " "}
              <span className="pd-session-added">+{part.added}</span>{" "}
              <span className="pd-session-removed">−{part.removed}</span>
            </>
          )}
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
 * What the desktop head moves off its row, behind an `ⓘ`: the advisor, the effort and the folder, each drawn when the session says it, and
 * no button with none. The list is the platform's popover.
 */
function SessionDetails({
  advisor,
  effort,
  folder,
}: {
  advisor: string | undefined;
  effort: string | undefined;
  folder: string | undefined;
}) {
  const popover = usePopoverNames("details");
  const rows = [
    { label: "Advisor", value: advisor },
    { label: "Effort", value: effort },
    { label: "Folder", value: folder },
  ].filter((row): row is { label: string; value: string } => row.value !== undefined);
  if (rows.length === 0) return null;
  return (
    <>
      <Button
        kind="icon"
        aria-label={DETAILS_LABEL}
        title={DETAILS_LABEL}
        popoverTarget={popover.id}
        style={{ anchorName: popover.anchor }}
      >
        <Info />
      </Button>
      <div
        id={popover.id}
        popover="auto"
        className="pd-session-details"
        style={{ positionAnchor: popover.anchor }}
      >
        <Terms rows={rows} className="pd-session-terms" />
      </div>
    </>
  );
}

const DETAILS_LABEL = "Session details";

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

/**
 * The Git view's icon, with the dot of the checks of the thread's own change requests. Its name says the whole account in words, since a
 * colour alone says it to nobody who cannot see it.
 */
function GitButton({
  recorded,
  shown,
  onToggle,
}: {
  recorded: WorkGit | undefined;
  shown: boolean;
  onToggle(): void;
}) {
  const account = gitAccount(recorded);
  const dot = checksDot(recorded);
  return (
    <Button
      kind="icon"
      aria-label={account}
      title={account}
      aria-pressed={shown}
      data-view="git"
      data-checks={dot}
      onClick={onToggle}
    >
      <GitPanel size={16} stroke={1.5} />
      {dot && <Dot />}
    </Button>
  );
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
  views,
  gitView,
  covered = false,
  search,
  caption,
  attention,
  work,
  grip,
  agent,
  onKeyDown,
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
  /**
   * The way to the thread's channel, at its message, where the channel may not be on screen: on the sessions board's panel and in a
   * thread's own window.
   */
  goTo?: { name: string; onGo(): void };
  /** The menu's `Detach`, which gives the thread a window of its own (#115): the main window's alone, whose menu then always shows. */
  onDetach?: (() => void) | undefined;
  /** The menu's `Attach`, which puts the thread back in the main window: a thread's own window's alone, whose menu then always shows. */
  onAttach?: (() => void) | undefined;
  /** The icons of the column's other views: the main window's column alone has them. */
  views?: ReactNode;
  /** The thread's Git view (code host design 6.1): whether it stands in the thread's place, and the press of its icon, after `views`. */
  gitView?: { shown: boolean; onToggle(): void } | undefined;
  /** Another view stands in the thread's place: the head then says of the thread, never of an agent shown under it. */
  covered?: boolean;
  /** The thread's own search (design 2.6): its magnifier stands before the other actions, pressed while the search's row is open. */
  search?: { open: boolean; onSearch(): void };
  /** The channel and bot, a lighter line after the title: a thread's own window names them, which its title bar no longer does. */
  caption?: string | undefined;
  /**
   * The sign before the title, where the window's own title no longer shows the mark: the thread waits for the owner, works (`work`), or
   * holds a reply not read. Given by a thread's own window alone.
   */
  attention?: Attention | undefined;
  work?: Work | undefined;
  /** What the window drags the thread by, before the title: given by a thread's own window alone, which has no strip while it holds one thread. */
  grip?: ReactNode;
  /** While an agent is shown in the thread's place: its title and data line, drawn in place of the thread's title and session line. */
  agent?: { title: ReactNode; data: ReactNode } | undefined;
  /** Takes a key from what holds the focus in the head: the panel's Escape out of a shown agent or the Git view. */
  onKeyDown?: KeyboardEventHandler | undefined;
}) {
  const held = () => store.snapshot().reading.channels.get(channel)?.threads.get(key);
  const thread = useSyncExternalStore(store.subscribe, held);
  const profile = useSyncExternalStore(store.subscribe, () => {
    const bot = held()?.bot;
    return bot === undefined ? undefined : store.snapshot().reading.profiles.get(bot);
  });
  const note = useThreadNote(store, notes, channel, key);
  const popover = usePopoverNames("note");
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
  // An agent shown under another view is kept there, with its open details, and the head says of the thread meanwhile.
  const onAgent = agent !== undefined && !covered;
  const heading = title !== undefined && <HeadTitle text={title} />;
  const session = thread.root !== undefined && isSession(thread);
  // Beside a shown agent's title the thread's status word would read as the agent's: the tag then only says `Not saved.`.
  const state = session && (
    <StateTag store={store} sources={notes} channel={channel} thread={key} status={!onAgent} />
  );
  const facts = sessionData(thread, profile);
  const { row, advisor, effort } = headFacts(facts);
  const kept = (content: ReactNode) =>
    agent && <Activity mode={covered ? "hidden" : "visible"}>{content}</Activity>;
  return (
    // While Escape has somewhere to go back to from the Git view, a click on the head's blank space leaves the focus in the panel.
    // biome-ignore lint/a11y/noStaticElementInteractions: it takes Escape from what holds the focus inside it
    <div
      className="pd-thread-head"
      onKeyDown={onKeyDown}
      tabIndex={gitView?.shown ? -1 : undefined}
    >
      <TitleRow
        places={
          <>
            {goTo && (
              <button type="button" className="pd-thread-go pd-one-line" onClick={goTo.onGo}>
                Go to <bdi>{goTo.name}</bdi>
              </button>
            )}
            {state}
          </>
        }
        groups={
          <>
            <span className="pd-head-group">
              {search && (
                <Button
                  kind="icon"
                  aria-label={THREAD_LABEL}
                  title={THREAD_LABEL}
                  aria-pressed={search.open}
                  onClick={search.onSearch}
                >
                  <Search size={16} stroke={1.5} />
                </Button>
              )}
              {notable && <NoteButton target={popover.id} anchor={popover.anchor} note={note} />}
              <SessionDetails
                advisor={advisor}
                effort={effort}
                folder={sessionFolder(thread.session)}
              />
            </span>
            {(views || gitView) && (
              <span className="pd-head-group">
                {views}
                {gitView && <GitButton recorded={thread.git} {...gitView} />}
              </span>
            )}
            <span className="pd-head-group">
              {menu().items.length > 0 && (
                <Button
                  kind="icon"
                  aria-label="Thread actions"
                  title="Thread actions"
                  aria-haspopup="menu"
                  onClick={(event) =>
                    void actions(event.detail === 0 ? menuPoint(event.currentTarget) : undefined)
                  }
                >
                  <Ellipsis size={16} />
                </Button>
              )}
              {onClose && <CloseButton label={closeLabel} onClose={onClose} />}
            </span>
            {thread.root !== undefined && (
              <NotePopover id={popover.id} anchor={popover.anchor} note={note} />
            )}
          </>
        }
      >
        {grip}
        {/* An agent's view marks the way back and says of a wait itself. */}
        {!onAgent && <ThreadSign mark={attention} work={work} />}
        {kept(agent?.title)}
        {!onAgent && heading}
        {/* An agent's title hidden under another view names nothing: CSS cannot tell it from one that shows. */}
        {!onAgent && title === undefined && !caption && <span className="pd-thread-unnamed" />}
        {caption && (
          <span className="pd-thread-caption">
            <bdi>{caption}</bdi>
          </span>
        )}
      </TitleRow>
      {kept(agent?.data)}
      {!onAgent && row && <SessionRow {...row} />}
    </div>
  );
}
