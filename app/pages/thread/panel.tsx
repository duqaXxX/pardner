/**
 * The column of one thread (`ThreadPanel`): its head, the list of its replies, the session's activity at the foot and the composer's
 * place, in the right column's cell (`panels/column/column.tsx`), which is a flex column, or filling a thread's own window (#115,
 * `thread-window/app.tsx`). The main window mounts one for the thread it has open,
 * a new one for each, so that each opens at its end with its task list closed, unless it is given a `target`: a row to bring to the top.
 *
 * A click on an agent's step (#617) puts the agent in the replies' place, its agents over it in turn; the thread's list is kept under
 * them, with its place and its open folds.
 */
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Attention } from "../../host-interface.ts";
import type { Stopper } from "../composer/view/composers.ts";
import { type AgentContent, agentViewOf, type OpenAgent } from "../panels/agent/content.ts";
import {
  AgentBody,
  AgentData,
  type Agents,
  AgentTitle,
  useAgentModel,
} from "../panels/agent/view.tsx";
import type { Menus } from "../shared/column/context-menu.ts";
import { createReveal, type RevealTarget } from "../shared/column/reveal.ts";
import { takesEscape } from "../shared/escape.ts";
import { threadTitle } from "../shared/reading/naming.ts";
import { rowId } from "../shared/rows/thread-rows.ts";
import { ThreadActivity } from "./activity.tsx";
import { ThreadHead } from "./head.tsx";
import { ThreadList, type ThreadListProps } from "./list.tsx";
import type { NoteSources } from "./note.tsx";

/** The thread the window has open, head to composer; `onClose` is the head's close button. */
export function ThreadPanel({
  menus,
  notes,
  onClose,
  closeLabel,
  goTo,
  onDetach,
  onAttach,
  selector,
  caption,
  attention,
  grip,
  composer,
  stop,
  target,
  onTaken,
  search,
  agents,
  live = true,
  opened = 0,
  onAgent,
  ...list
}: Omit<ThreadListProps, "reveal" | "onOpenAgent"> & {
  menus: Menus;
  /** What the head's note and state are written through. */
  notes: NoteSources;
  /** The head's close button, which a thread's own window has none of. */
  onClose?: () => void;
  /** Its name, when not `Close the thread`. */
  closeLabel?: string;
  /** The head's `Go to #channel`, drawn only on the sessions board. */
  goTo?: { name: string; onGo(): void };
  /** The head menu's `Detach` (#115), given by the main window alone. */
  onDetach?: () => void;
  /** The head menu's `Attach`, given by a thread's own window alone. */
  onAttach?: () => void;
  /** The right column's selector, with a panel to switch to: the head is then the panels' own. */
  selector?: ReactNode;
  /** The head's channel and bot, given by a thread's own window alone. */
  caption?: string;
  /** The head's dot for a thread that needs the owner, given by a thread's own window alone. */
  attention?: Attention;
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
  /** Raised by each opening of a thread, with a row to show or without: a shown agent then returns to it. */
  opened?: number;
  /** Told while an agent is shown, and the thread's replies are so not on screen. */
  onAgent?: ((shown: boolean) => void) | undefined;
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
  const [stack, setStack] = useState<readonly AgentContent[]>([]);
  // What last brought the owner to the thread: a new one returns to it, in the render that draws its row.
  const [heard, setHeard] = useState({ opened, n: target?.n });
  const returns = opened !== heard.opened || (target !== undefined && target.n !== heard.n);
  if (returns) setHeard({ opened, n: target?.n ?? heard.n });
  if (stack.length > 0 && (returns || search?.open || search?.list !== undefined)) setStack([]);
  const top = stack.at(-1);
  const model = useAgentModel(top, agents, reading, live);
  const shown = top !== undefined;
  useLayoutEffect(() => {
    if (!shown) return;
    onAgent?.(true);
    return () => onAgent?.(false);
  }, [shown, onAgent]);
  // The rows are memoised: one function for the panel's life, which closes the search that would stand where the agent does.
  const searching = useRef(search);
  searching.current = search;
  const openAgent: OpenAgent = useCallback(
    (line) => {
      searching.current?.onClose();
      const held = reading.snapshot().reading.channels.get(channel)?.threads.get(thread);
      const from = {
        bot: line.ref.device,
        about: { channel, thread },
        ...(held && { threadTitle: threadTitle(held) }),
      };
      setStack([agentViewOf(line.fields, from)]);
    },
    [reading, channel, thread],
  );
  const back = () => setStack((now) => now.slice(0, -1));
  const onEscape = (event: KeyboardEvent) => {
    if (!takesEscape(event.nativeEvent)) return;
    event.preventDefault();
    back();
  };
  // A new view for each agent reached: its open steps, its `Details` and its focus are its own.
  const level = top && `${stack.length} ${top.run}`;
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
        selector={selector}
        caption={caption}
        attention={attention}
        grip={grip}
        {...(search && { search: { open: search.open, onSearch: search.onSearch } })}
        {...(top &&
          agents && {
            agent: {
              title: (
                <AgentTitle
                  key={`title ${level}`}
                  content={top}
                  reading={reading}
                  marks={agents.marks}
                  onBack={back}
                  onKeyDown={onEscape}
                />
              ),
              data: model && (
                // The head draws the two as siblings where the thread's state stands beside neither: a key each.
                <AgentData key={`data ${level}`} content={top} model={model} onKeyDown={onEscape} />
              ),
            },
          })}
      />
      {search?.open && search.row}
      {search?.list}
      {top && agents && model && (
        <AgentBody
          key={level}
          content={top}
          model={model}
          reading={reading}
          agents={agents}
          onOpenAgent={(content) => setStack((now) => [...now, content])}
          onThread={() => setStack([])}
          onKeyDown={onEscape}
        />
      )}
      {/* Kept while the search list or an agent shows: its place and its open folds are what the reader comes back to. */}
      <ThreadList
        {...list}
        menus={menus}
        reveal={reveal}
        target={target}
        kept={search?.list !== undefined || shown}
        onOpenAgent={agents ? openAgent : undefined}
      />
      {!shown && (
        <ThreadActivity
          store={reading}
          channel={channel}
          thread={thread}
          presence={list.presence}
          stop={stop}
          onTask={(line) => reveal.to({ channel, root: rowId(line) })}
        />
      )}
      {!shown && composer}
    </>
  );
}
