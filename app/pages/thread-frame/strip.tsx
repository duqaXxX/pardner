/**
 * The strip of a thread window's host (#571, point 6, D4, D5, D7): a tab for each thread the window holds, drawn from the list the main
 * process tells. A click selects a tab and its `x` closes it; the arrow keys, Home and End move the focus along the tabs and Enter or Space
 * select the one focused; a tab dragged inside the strip is moved, one of another window dropped on it joins, and one released over nothing
 * is torn out. Everything but the tabs and their buttons moves the window, and the traffic lights stand over the first 80 points. A tab is at most
 * 250 points wide and gives way down to 180 when the strip is full; the tabs that then do not fit are listed by the button at the strip's end.
 * It holds no thread's data and no store of its own: each tab's title and signs (`ThreadSign`) come from the main process.
 */
import {
  type DragEvent,
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { cutAt } from "../../../src/core/reply/words.ts";
import {
  type HostOf,
  MAX_LABEL,
  MAX_MENU,
  type TabList,
  type TabStatus,
} from "../../host-interface.ts";
import { chorded } from "../shared/chorded.ts";
import { Dot } from "../shared/components/dot.tsx";
import { ThreadSign } from "../shared/components/thread-sign.tsx";
import { Cross, Menu } from "../shared/icons.tsx";
import { STATE_WORDS } from "../shared/state/state.ts";
import { carriesTab, TAB_TYPE, tabIdOf } from "../shared/tab-drag.ts";
import { indexAfter, slotAt } from "./slots.ts";
import type { StripStore } from "./state.ts";
import "./strip.css";

/** The tab being dragged from this strip; `lifted` once its own look is drawn (the drag's picture is taken from the tab as it was). */
interface Drag {
  readonly id: number;
  readonly lifted: boolean;
}

/** A tab's title with its status word, the title cut so that the whole stays within `most` code points. */
const named = (title: string, status: TabStatus | undefined, most = Number.POSITIVE_INFINITY) => {
  const word = status === undefined ? "" : ` · ${STATE_WORDS[status]}`;
  return `${cutAt(title, most - word.length)}${word}`;
};

/** The dot of `mark` leads a menu entry's label as it does the window's title, within the label's limit. */
const entryOf = ({ id, title, mark, status }: TabList["tabs"][number]) => {
  const label = named(title, status, MAX_LABEL - 2);
  return { is: "item" as const, id: String(id), label: mark === undefined ? label : `● ${label}` };
};

export function Strip({ host, store }: { host: HostOf<"thread-frame">; store: StripStore }) {
  const { tabs, shown } = useSyncExternalStore(store.subscribe, store.get);
  const bar = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // Whether the drag of this strip's own tab has asked the main process for a move: the request focuses the shown tab by itself.
  const moved = useRef(false);
  // Where a tab dropped now would land: the place before the tab at `slot`, or the end.
  const [slot, setSlot] = useState<number | null>(null);
  // The tab that holds the focus, which holds the Tab key's stop while it does.
  const [focus, setFocus] = useState<number | null>(null);
  // The one tab the Tab key reaches: the focused one, else the shown one, else the first (a list that names none, or a tab that left).
  const stop = [focus, shown].find((id) => tabs.some((tab) => tab.id === id)) ?? tabs[0]?.id;

  // The tabs that are not wholly in view, for the button that lists them. Measured when the tabs change, when the strip scrolls and when it is resized.
  const [hidden, setHidden] = useState<readonly number[]>([]);
  const more = useRef<HTMLButtonElement>(null);
  const measure = () => {
    const el = bar.current;
    if (el === null) return;
    // Whether the tabs fit is judged with the button's room given back to them, so that the same tabs in the same window show the same button
    // whatever came before: with the button the tabs have 38 points less, and a count made against that would keep a tab cut that has room.
    const button = more.current;
    const style = button === null ? undefined : getComputedStyle(button);
    const room =
      button === null || style === undefined
        ? 0
        : button.offsetWidth + parseFloat(style.marginLeft) + parseFloat(style.marginRight);
    const fits = el.scrollWidth <= el.clientWidth + room + 1;
    const box = el.getBoundingClientRect();
    const ids = fits
      ? []
      : [...el.children].flatMap((item) => {
          const { left, right } = item.getBoundingClientRect();
          const id = Number(item.querySelector<HTMLElement>("[data-id]")?.dataset.id);
          return left < box.left - 1 || right > box.right + 1 ? [id] : [];
        });
    setHidden((now) =>
      now.length === ids.length && now.every((id, at) => id === ids[at]) ? now : ids,
    );
  };
  /** The tab `id`, the shown one by default, brought into view: a scroll the owner made, or a narrower window, may have taken it out. */
  const reveal = (id?: number) =>
    bar.current
      ?.querySelector(id === undefined ? '[aria-selected="true"]' : `[data-id="${id}"]`)
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tabs and the one shown are what the widths and the scroll follow
  useLayoutEffect(measure, [tabs, shown]);
  // The bar exists only while the window holds two tabs or more.
  const striped = tabs.length > 1;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `measure` reads the bar and sets a state, and is the same work each time
  useEffect(() => {
    const watched = bar.current;
    if (watched === null) return;
    // A window made narrower takes room from the tabs on the right, where the shown one may stand: it is brought back into view.
    const watch = new ResizeObserver(() => {
      reveal();
      measure();
    });
    watch.observe(watched);
    return () => watch.disconnect();
  }, [striped]);

  // The shown tab stays in view as the tabs scroll, and when the button for the tabs out of view appears and takes room from the tabs.
  const listed = hidden.length > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a tab added before the shown one moves it, and a new title moves nothing
  useLayoutEffect(() => {
    reveal();
  }, [shown, tabs.length, listed]);
  // A tab that has gone from the list (moved to another window) is no drag of this strip: no `dragend` reaches a tab that is gone.
  const dragged = drag !== null && tabs.some(({ id }) => id === drag.id) ? drag : null;
  useEffect(() => {
    if (drag !== null && dragged === null) setDrag(null);
  }, [drag, dragged]);

  const ask = (call: Promise<unknown>) => void call.catch(() => {});
  const from = dragged === null ? -1 : tabs.findIndex(({ id }) => id === dragged.id);
  const boxes = () =>
    [...(bar.current?.children ?? [])].map((item) => item.getBoundingClientRect());
  /** The place the pointer at `x` means: among the tabs for the strip's own tab, the end for a tab that joins. */
  const placeAt = (x: number) => (dragged === null ? tabs.length : slotAt(boxes(), x));

  const over = (event: DragEvent) => {
    if (!carriesTab(event.dataTransfer)) return;
    // Taken by the whole strip, a gap included: a release in a gap of its own strip is a move, not a tear.
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const place = placeAt(event.clientX);
    setSlot(dragged !== null && indexAfter(from, place) === from ? null : place);
  };
  const drop = (event: DragEvent) => {
    if (!carriesTab(event.dataTransfer)) return;
    event.preventDefault();
    setSlot(null);
    const id = tabIdOf(event.dataTransfer);
    if (id === undefined) return;
    const at = tabs.findIndex((tab) => tab.id === id);
    if (at < 0) return ask(host.joinTab({ id }));
    // A tab of this strip takes the place under the pointer, whatever the state of its drag: the state is lost when the page loads again.
    const index = indexAfter(at, slotAt(boxes(), event.clientX));
    if (index === at) return;
    moved.current = true;
    ask(host.reorderTab({ id, index }));
  };
  const leave = (event: DragEvent) => {
    if (
      !(event.relatedTarget instanceof Node) ||
      !event.currentTarget.contains(event.relatedTarget)
    )
      setSlot(null);
  };

  const step = (event: KeyboardEvent, at: number) => {
    const target = {
      ArrowRight: (at + 1) % tabs.length,
      ArrowLeft: (at - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    const id = tabs[at]?.id;
    if (chorded(event)) return;
    if (target === undefined && event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (target === undefined) return id === undefined ? undefined : ask(host.selectTab({ id }));
    bar.current?.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus();
  };

  // What the tabs out of view ask, the more urgent first: the button carries it, since no scrollbar says there is more.
  const marks = tabs.filter(({ id }) => hidden.includes(id)).map(({ mark }) => mark);
  const worst = marks.includes("waiting")
    ? "waiting"
    : marks.includes("unread")
      ? "unread"
      : undefined;

  // A window of one thread has no strip: the main process covers it with the view, and nothing is left for a reader of the page to meet.
  if (tabs.length < 2) return null;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop has no control of its own; the tabs inside are the strip's controls
    <div
      className="pd-strip"
      onDragEnter={over}
      onDragOver={over}
      onDrop={drop}
      onDragLeave={leave}
    >
      <div
        ref={bar}
        className="pd-strip-tabs"
        role="tablist"
        aria-label="Threads"
        onScroll={measure}
        onWheel={(event) => {
          // The tabs have no scrollbar to drag: the wheel moves them sideways, turned up and down or, on a trackpad, sideways.
          event.currentTarget.scrollLeft +=
            Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
        }}
      >
        {tabs.map(({ id, title, mark, work, status }, at) => (
          <div
            key={id}
            className="pd-strip-item"
            data-shown={id === shown ? "" : undefined}
            data-marked={mark}
            data-dragging={dragged?.id === id && dragged.lifted ? "" : undefined}
            data-drop={
              slot === at
                ? "before"
                : slot === tabs.length && at === tabs.length - 1
                  ? "after"
                  : undefined
            }
          >
            <span className="pd-strip-foot" data-side="left" aria-hidden="true" />
            <span className="pd-strip-foot" data-side="right" aria-hidden="true" />
            <div
              role="tab"
              className="pd-strip-tab"
              data-id={id}
              aria-selected={id === shown}
              tabIndex={stop === id ? 0 : -1}
              title={named(title, status)}
              draggable
              onClick={() => ask(host.selectTab({ id }))}
              onKeyDown={(event) => step(event, at)}
              onFocus={() => setFocus(id)}
              onBlur={() => setFocus(null)}
              onDragStart={(event) => {
                event.dataTransfer.setData(TAB_TYPE, String(id));
                event.dataTransfer.effectAllowed = "move";
                moved.current = false;
                setDrag({ id, lifted: false });
                requestAnimationFrame(() =>
                  setDrag((now) => (now?.id === id ? { id, lifted: true } : now)),
                );
              }}
              onDragEnd={(event) => {
                setDrag(null);
                setSlot(null);
                // Released over nothing the system takes: a window of its own at that point. The main process leaves alone a point that
                // is inside the window (a drag cancelled with Escape).
                if (event.dataTransfer.dropEffect === "none")
                  ask(
                    host.tearTab({
                      id,
                      x: Math.round(event.screenX),
                      y: Math.round(event.screenY),
                    }),
                  );
                // A drag that asked for nothing (a drop in place, or a page of the window took it) still leaves the keys in this strip,
                // which the press on the tab made the target: asking for the shown tab gives them back to its page.
                else if (!moved.current && shown !== null) ask(host.selectTab({ id: shown }));
                moved.current = false;
              }}
            >
              <ThreadSign mark={mark} work={work} status={status} />
              <span className="pd-strip-title pd-one-line">
                <bdi>{title}</bdi>
              </span>
            </div>
            <button
              type="button"
              className="pd-strip-close"
              aria-label={`Close ${title}`}
              tabIndex={-1}
              onClick={() => ask(host.closeTab({ id }))}
            >
              <Cross size={10} stroke={1.8} />
            </button>
          </div>
        ))}
      </div>
      {hidden.length > 0 && (
        <button
          type="button"
          ref={more}
          className="pd-strip-more"
          aria-label={`${hidden.length} more ${hidden.length === 1 ? "thread" : "threads"}`}
          aria-haspopup="menu"
          onClick={(event) => {
            const at = event.currentTarget.getBoundingClientRect();
            const entries = hidden.flatMap((id) => tabs.filter((tab) => tab.id === id));
            ask(
              host
                .popMenu({
                  items: entries.slice(0, MAX_MENU).map(entryOf),
                  at: { x: Math.round(at.left), y: Math.round(at.bottom) },
                })
                .then((chosen) => {
                  // A menu that chose nothing leaves the keys with this strip: the shown tab takes them back, and the owner's scroll stays.
                  // A tab chosen is brought into view here, since the tab already shown, which the owner scrolled away from, changes nothing
                  // in the main process.
                  const id = chosen === null ? shown : Number(chosen);
                  if (id === null) return undefined;
                  if (chosen !== null) reveal(id);
                  return host.selectTab({ id });
                }),
            );
          }}
        >
          <Menu size={14} stroke={1.6} />
          {worst !== undefined && <Dot waiting={worst === "waiting"} />}
        </button>
      )}
    </div>
  );
}
