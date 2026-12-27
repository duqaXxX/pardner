/**
 * The column of one thread (`ThreadPanel`): its head, and in its body the list of its replies, the session's activity at the foot and the
 * composer's place, in the right column's cell (`panels/column/column.tsx`), which is a flex column, or filling a thread's own window (#115,
 * `thread-window/app.tsx`). The main window mounts one for the thread it has open,
 * a new one for each, so that each opens at its end with its task list closed, unless it is given a `target`: a row to bring to the top.
 *
 * A click on an agent's step (#617) puts the agent in the replies' place, its agents over it in turn; the thread's list is kept under
 * them, with its place and its open folds. The head's Git icon puts the thread's Git view there the same way (code host design 6.1).
 */
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Attention, Work } from "../../host-interface.ts";
import type { Stopper } from "../composer/view/composers.ts";
import type { Controller } from "../composer/view/controller.ts";
import type { OpenAgent } from "../panels/agent/content.ts";
import {
  AgentBody,
  AgentData,
  type Agents,
  AgentTitle,
  useAgentStack,
} from "../panels/agent/view.tsx";
import { type GitCards, GitView } from "../panels/git/view.tsx";
import type { Menus } from "../shared/column/context-menu.ts";
import { createReveal, type RevealTarget } from "../shared/column/reveal.ts";
import { takesEscape } from "../shared/escape.ts";
import { rowId } from "../shared/rows/thread-rows.ts";
import { ThreadActivity } from "./activity.tsx";
import { ThreadHead } from "./head.tsx";
import { ThreadList, type ThreadListProps } from "./list.tsx";
import type { NoteSources } from "./note.tsx";
import "./panel.css";

/** What stands in the replies' place: an agent, which has no composer under it, or the thread's Git view, which has one. */
export type Away = "agent" | "git";

/** The thread the window has open, head to composer; `onClose` is the head's close button. */
export function ThreadPanel({
  menus,
  notes,
  onClose,
  closeLabel,
  goTo,
  onDetach,
  onAttach,
  views,
  covered = false,
  caption,
  attention,
  work,
  grip,
  composer,
  stop,
  target,
  onTaken,
  search,
  agents,
  live = true,
  opened = 0,
  onAway,
  sends,
  gitCards,
  onShow,
  ...list
}: Omit<ThreadListProps, "reveal" | "onOpenAgent"> & {
  menus: Menus;
  /** What the head's note and state are written through. */
  notes: NoteSources;
  /** The head's close button, which a thread's own window has none of. */
  onClose?: () => void;
  /** Its name, when not `Close the thread`. */
  closeLabel?: string;
  /** The head's `Go to #channel`, drawn on the sessions board and in a thread's own window. */
  goTo?: { name: string; onGo(): void };
  /** The head menu's `Detach` (#115), given by the main window alone. */
  onDetach?: () => void;
  /** The head menu's `Attach`, given by a thread's own window alone. */
  onAttach?: () => void;
  /** The icons of the column's other views, for the head: the main window's column alone has them. */
  views?: ReactNode;
  /** Another view stands in the body's place: the thread is kept under it, `inert`, and the head stays. */
  covered?: boolean;
  /** The head's channel and bot, given by a thread's own window alone. */
  caption?: string;
  /** The head's sign for a thread that needs the owner or works, given by a thread's own window alone. */
  attention?: Attention;
  work?: Work;
  /** What the window drags the thread by, before the title, given by a thread's own window alone. */
  grip?: ReactNode;
  /** Under the activity row (the composer's, P7). */
  composer?: ReactNode;
  /** The activity row's Stop. */
  stop?: Stopper;
  /** A row the list is to open at, which the panel hands to its own `Reveal` (held until the list is drawn) once for each `n`. */
  target?: RevealTarget | undefined;
  /** Told of the `n` of a target once it is handed over, so that whoever holds it can let it go. */
  onTaken?: ((n: number) => void) | undefined;
  /**
   * The thread's own search (design 2.6), given to the panel of the side column alone: whether its row stands, the magnifier's press, the row, and the list that takes the place of the
   * thread's rows while it is shown (none otherwise).
   */
  search?: {
    open: boolean;
    onSearch(): void;
    onClose(): void;
    row: ReactNode;
    list: ReactNode | undefined;
  };
  /** What an agent is shown with: without it no agent's step is a button. */
  agents?: Agents | undefined;
  /** False while the panel is not on screen: a shown agent then asks its bot nothing. */
  live?: boolean;
  /** Raised by each opening of a thread, with a row to show or without: a shown agent or the Git view then returns to it. */
  opened?: number;
  /** Told which of the two is shown, while the thread's replies are so not on screen. */
  onAway?: ((away: Away | undefined) => void) | undefined;
  /** The thread's composer: a send from it goes back from the Git view to the conversation. */
  sends?: Pick<Controller, "get" | "subscribe"> | undefined;
  /** The cards a row of the Git view opens: the main window's column alone has them. */
  gitCards?: GitCards | undefined;
  /** Brings the thread forward from under another view of the column, where the Git icon is pressed over it. */
  onShow?: (() => void) | undefined;
}) {
  const { reading, channel, thread } = list;
  // The list's own: the window's `reveal` is the conversation's, and the two lists are of one channel.
  const [reveal] = useState(createReveal);
  useLayoutEffect(() => {
    if (!target) return;
    reveal.to(target.request);
    onTaken?.(target.n);
  }, [target, reveal, onTaken]);

  // The agents shown in the thread's place, each over the one that launched it; none is the thread.
  const {
    top,
    model,
    level,
    open: showAgent,
    push,
    back,
    clear,
  } = useAgentStack({ agents, reading, channel, thread, live });
  // What last brought the owner to the thread: a new one returns to it, in the render that draws its row.
  const [heard, setHeard] = useState({ opened, n: target?.n });
  const returns = opened !== heard.opened || (target !== undefined && target.n !== heard.n);
  if (returns) setHeard({ opened, n: target?.n ?? heard.n });
  const searched = search?.open || search?.list !== undefined;
  if (top && (returns || searched)) clear();
  const shown = top !== undefined;
  // The thread whose Git view stands in its replies' place: another thread starts with its replies.
  const place = `${channel} ${thread}`;
  const [gitOf, setGit] = useState<string>();
  const git = gitOf === place;
  if (git && (returns || searched || covered)) setGit(undefined);
  const body = useRef<HTMLDivElement>(null);
  // A list open over the thread is in the top layer, where it would keep the next Escape.
  useLayoutEffect(() => {
    if (!covered) return;
    for (const open of body.current?.querySelectorAll<HTMLElement>(":popover-open") ?? [])
      open.hidePopover();
  }, [covered]);
  const away: Away | undefined = shown ? "agent" : git ? "git" : undefined;
  useLayoutEffect(() => {
    if (!away) return;
    onAway?.(away);
    return () => onAway?.(undefined);
  }, [away, onAway]);
  // The rows are memoised: one function for the panel's life, which closes the search that would stand where the agent does.
  const searching = useRef(search);
  searching.current = search;
  const openAgent: OpenAgent = useCallback(
    (line) => {
      searching.current?.onClose();
      showAgent(line);
    },
    [showAgent],
  );
  const leaveGit = useCallback(() => setGit(undefined), []);
  const toggleGit = () => {
    if (git) return leaveGit();
    // What else stands in the replies' place gives it up.
    searching.current?.onClose();
    clear();
    onShow?.();
    setGit(place);
  };
  const goBack = (event: KeyboardEvent) => {
    if (!takesEscape(event.nativeEvent)) return;
    event.preventDefault();
    if (git) leaveGit();
    else back();
  };
  // While an agent or the Git view is drawn, Escape goes back one level wherever the focus is in the panel: in its head and in its body.
  const onEscape = away && !covered ? goBack : undefined;
  return (
    <>
      <ThreadHead
        store={reading}
        channel={channel}
        thread={thread}
        menus={menus}
        notes={notes}
        onClose={onClose}
        closeLabel={closeLabel}
        {...(goTo && { goTo })}
        onDetach={onDetach}
        onAttach={onAttach}
        views={views}
        gitView={{ shown: git, onToggle: toggleGit }}
        covered={covered}
        caption={caption}
        attention={attention}
        work={work}
        grip={grip}
        onKeyDown={onEscape}
        {...(search && { search: { open: search.open, onSearch: search.onSearch } })}
        {...(top &&
          agents && {
            agent: {
              title: (
                <AgentTitle
                  key={`title ${level}`}
                  content={top}
                  reading={reading}
                  agents={agents}
                  onBack={back}
                />
              ),
              data: model && (
                // A key for each agent reached, as the title's: its `Details` are its own.
                <AgentData key={`data ${level}`} content={top} model={model} />
              ),
            },
          })}
      />
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it takes Escape from what holds the focus inside it */}
      <div
        ref={body}
        className="pd-thread-body"
        inert={covered}
        onKeyDown={onEscape}
        // A click on its blank space leaves the focus in the panel, whose Escape goes back from the Git view.
        tabIndex={git ? -1 : undefined}
      >
        {search?.open && search.row}
        {search?.list}
        {top && agents && model && (
          <AgentBody
            key={level}
            content={top}
            model={model}
            reading={reading}
            agents={agents}
            onOpenAgent={push}
            onThread={clear}
          />
        )}
        {git && (
          <GitView
            reading={reading}
            channel={channel}
            thread={thread}
            cards={gitCards}
            sends={sends}
            onSent={leaveGit}
          />
        )}
        {/* Kept while the search list, an agent or the Git view shows: its place and its open folds are what the reader comes back to. */}
        <ThreadList
          {...list}
          menus={menus}
          reveal={reveal}
          target={target}
          kept={search?.list !== undefined || away !== undefined}
          onOpenAgent={agents ? openAgent : undefined}
        />
        {!shown && (
          <ThreadActivity
            store={reading}
            channel={channel}
            thread={thread}
            presence={list.presence}
            stop={stop}
            onTask={(line) => {
              leaveGit();
              reveal.to({ channel, root: rowId(line) });
            }}
          />
        )}
        {!shown && composer}
      </div>
    </>
  );
}
