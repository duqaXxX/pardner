/**
 * A column's list as it scrolls: it opens on its newest and stays there while the reader is
 * at the end, holds the row in view when older ones arrive above, and goes to a row when asked. A click that opens what stands under a
 * row (`data-opens`) leaves that row where it is. A row is an element with its key in
 * `data-row`, and no row stands inside another. Chromium's own anchoring stays on beside it. A class, for `getSnapshotBeforeUpdate`:
 * what is on screen is read before a commit changes it, which no hook does. So is the selection, which a growing text would lose
 * (`selection.ts`).
 * Nothing waits for a frame, which a locked Mac does not draw.
 */
import { Component, createRef, type MouseEvent, type ReactNode } from "react";
import type { Hex } from "../reading/ids.ts";
import { firstMark } from "../rows/found.ts";
import { atEnd, follows } from "./follow.ts";
import { REVEAL_INPUTS, type Reveal, type RevealRequest, TOP } from "./reveal.ts";
import { holdSelection, keptSelection } from "./selection.ts";
import "./column.css";

export interface ScrollerProps {
  channel: Hex;
  /** The keys of the rows drawn, oldest first, each its element's `data-row`. */
  keys: readonly string[];
  reveal?: Reveal | undefined;
  /**
   * How many of the rows in view are read before a commit, the first of them still drawn after it being held: more than one where the
   * rows above can take a row's key away, as older calls that join a thread's fold do. 1 by default.
   */
  holds?: number;
  /** Another list takes this one's place for a while: it has no height and is out of sight, with its position kept (`display: none` would lose it). */
  kept?: boolean | undefined;
  onContextMenu(event: MouseEvent): void;
  children: ReactNode;
}

/** What is read of the list before a commit changes it. */
interface Kept {
  /** The rows to hold, the first in view, and how far under the list's top the content of each starts. */
  readonly anchors?: readonly { readonly key: string; readonly offset: number }[] | undefined;
  /** Puts the selection back. */
  readonly selection?: (() => void) | undefined;
}

const LISTEN = { capture: true, passive: true } as const;

const end = (list: Element): number => list.scrollHeight - list.clientHeight;

/** How far under the list's top `element` starts. */
const under = (element: Element, list: Element): number =>
  element.getBoundingClientRect().top - list.getBoundingClientRect().top;

// What a row draws under its day word and its head, which it loses when one above joins it: a message's text, a call, a fold, a row of
// a preview's body, a run's line, a request.
const CONTENT =
  ".pd-msg-body, .pd-call, .pd-call-record, .pd-fold, .pd-body, .pd-msg-unreadable, .pd-note, .pd-request";
const contentOf = (row: Element): Element => row.querySelector(CONTENT) ?? row;

export class Scroller extends Component<ScrollerProps> {
  private readonly list = createRef<HTMLDivElement>();
  private readonly rows = createRef<HTMLDivElement>();
  /** The reader is at the end, where the list keeps them. */
  private following = true;
  /** The position last seen or set. */
  private lastTop = 0;
  /** The end as the size observer last read it. */
  private lastEnd = 0;
  /** The key of the row the list holds at its top. */
  private revealing: string | undefined;
  /** The row held is a search's hit: the words marked in it come into view too. */
  private searched = false;
  /** A click has just opened something: the end is read again once it is drawn. */
  private opened = false;
  private sizes: ResizeObserver | undefined;
  private unsubscribe: (() => void) | undefined;
  private release: (() => void) | undefined;

  override componentDidMount() {
    const list = this.list.current as HTMLDivElement;
    // The list too: a shorter window changes neither its content nor its position, and would hide the newest lines.
    this.sizes = new ResizeObserver(() => {
      // What was opened may have left the reader at the end still, as in a list too short to scroll.
      if (this.opened) this.following = atEnd(list.scrollTop, end(list));
      this.opened = false;
      this.settle();
      this.lastEnd = end(list);
    });
    this.sizes.observe(list);
    this.sizes.observe(this.rows.current as HTMLDivElement);
    this.release = holdSelection(list);
    this.pin();
    this.lastEnd = end(list);
    const { reveal, channel } = this.props;
    this.unsubscribe = reveal?.subscribe(() => this.show(reveal.take(channel)));
    this.show(reveal?.take(channel, true));
  }

  override getSnapshotBeforeUpdate(before: ScrollerProps): Kept {
    // A row changed its place: older ones arrived above, or one went. One added at the end moves none, and a reader of a
    // typed word's growing answer is then left to the engine's anchoring.
    const moved = before.keys.some((key, at) => this.props.keys[at] !== key);
    return {
      anchors: moved && !this.following && this.revealing === undefined ? this.inView() : undefined,
      selection: keptSelection(this.list.current as HTMLDivElement),
    };
  }

  override componentDidUpdate(_: ScrollerProps, __: unknown, kept: Kept) {
    kept.selection?.();
    if (kept.anchors) this.hold(kept.anchors);
    else this.settle();
  }

  override componentWillUnmount() {
    this.sizes?.disconnect();
    this.unsubscribe?.();
    this.release?.();
    for (const input of REVEAL_INPUTS) removeEventListener(input, this.letGo, LISTEN);
  }

  private drawn(): HTMLElement[] {
    return [...(this.rows.current as HTMLDivElement).querySelectorAll<HTMLElement>("[data-row]")];
  }

  private row(key: string): HTMLElement | undefined {
    if (key === TOP) return this.rows.current ?? undefined;
    return this.drawn().find((row) => row.dataset.row === key);
  }

  private inView(): NonNullable<Kept["anchors"]> {
    const list = this.list.current as HTMLDivElement;
    const { top, bottom } = list.getBoundingClientRect();
    const rows = this.drawn();
    const seen = (row: Element) => contentOf(row).getBoundingClientRect().bottom > top + 0.5;
    // Older rows arrive under the older-messages row, which may have others above it (a channel's running threads): what is in
    // view under it is what must not move.
    const older = (this.rows.current as HTMLDivElement).querySelector(".pd-older");
    let first = older
      ? rows.findIndex(
          (row) =>
            older.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING &&
            seen(row) &&
            row.getBoundingClientRect().top < bottom,
        )
      : -1;
    if (first < 0) first = rows.findIndex(seen);
    if (first < 0) return [];
    return rows.slice(first, first + (this.props.holds ?? 1)).map((row) => ({
      key: row.dataset.row as string,
      offset: under(contentOf(row), list),
    }));
  }

  private pin() {
    if (!this.following) return;
    const list = this.list.current as HTMLDivElement;
    list.scrollTop = list.scrollHeight;
    this.lastTop = list.scrollTop;
  }

  /** Puts the list where it is kept: at its end while following, or at the row it holds, when nothing is followed. */
  private settle() {
    this.toRow();
    this.pin();
  }

  /** Puts the first of `anchors` still drawn back where it was, by what it moved: nothing, where the engine's anchoring already did. */
  private hold(anchors: NonNullable<Kept["anchors"]>) {
    const list = this.list.current as HTMLDivElement;
    const kept = anchors.find(({ key }) => this.row(key));
    const row = kept && this.row(kept.key);
    if (!kept || !row) return;
    list.scrollTop += under(contentOf(row), list) - kept.offset;
    // The scroll event of this move comes before the size observer's: without both, a page taller than what lies under the
    // reader would read as the reader back at the end.
    this.lastTop = list.scrollTop;
    this.lastEnd = end(list);
  }

  /** Starts to hold the row of `request` at the top. One the list does not draw is let be, and its asker is not told. */
  private show(request: RevealRequest | undefined) {
    const row = request && this.row(request.root);
    if (!request || !row) return;
    this.revealing = request.root;
    this.searched = request.words !== undefined;
    this.following = false;
    for (const input of REVEAL_INPUTS) addEventListener(input, this.letGo, LISTEN);
    this.toRow();
    request.landed?.(row);
  }

  private toRow() {
    if (this.revealing === undefined) return;
    const list = this.list.current as HTMLDivElement;
    const row = this.row(this.revealing);
    if (!row) return;
    list.scrollTop += under(row, list);
    if (this.searched) this.toMark(this.revealing);
    this.lastTop = list.scrollTop;
  }

  /**
   * The words a search marked in the row held, or in the rows of its preview's body: the first comes to the middle of the view when it
   * stands past the view's foot, as under a long message or preview.
   */
  private toMark(key: string) {
    const list = this.list.current as HTMLDivElement;
    const mark = firstMark(
      this.drawn().filter(
        ({ dataset }) => dataset.row === key || dataset.row?.startsWith(`${key}.`),
      ),
    );
    const view = list.getBoundingClientRect();
    if (mark && mark.bottom > view.bottom)
      list.scrollTop += mark.top - view.top - (view.height - mark.height) / 2;
  }

  private readonly clicked = ({ target }: MouseEvent) => {
    const button = (target as Element).closest("[data-opens]");
    if (!button) return;
    // Opening keeps the reader where they are. A close may leave them at the end with no scroll to say so: the end is read
    // again once drawn, either way.
    if (button.getAttribute("aria-expanded") === "false") this.following = false;
    this.opened = true;
  };

  private readonly letGo = () => {
    const list = this.list.current as HTMLDivElement;
    for (const input of REVEAL_INPUTS) removeEventListener(input, this.letGo, LISTEN);
    this.revealing = undefined;
    this.following = atEnd(list.scrollTop, end(list));
    this.lastTop = list.scrollTop;
    this.lastEnd = end(list);
  };

  private readonly scrolled = () => {
    // While a row is held, a scroll is the hold's own and says nothing of the reader.
    if (this.revealing !== undefined) return;
    const list = this.list.current as HTMLDivElement;
    const top = list.scrollTop;
    const { lastTop, lastEnd } = this;
    this.following = follows(this.following, { top, end: end(list), lastTop, lastEnd });
    this.lastTop = top;
  };

  override render() {
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: one handler for the menus of every row, each of which is text to read
      <div
        ref={this.list}
        className={this.props.kept ? "pd-list pd-list-kept scroll" : "pd-list scroll"}
        onScroll={this.scrolled}
        onClickCapture={this.clicked}
        onContextMenu={this.props.onContextMenu}
      >
        <div ref={this.rows} className="pd-list-rows">
          {this.props.children}
        </div>
      </div>
    );
  }
}
