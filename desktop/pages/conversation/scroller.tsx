/**
 * The column's list as it scrolls (the scroll anchors of `ChannelView.swift`): it opens on its newest and stays there while the reader is
 * at the end, holds the message in view when older ones arrive above, and goes to a thread's message when asked. Chromium's own anchoring
 * stays on beside it. A class, for `getSnapshotBeforeUpdate`: what is on screen is read before a commit changes it, which no hook does.
 * So is the selection, which a growing text would lose (`selection.ts`).
 * Nothing waits for a frame, which a locked Mac does not draw.
 */
import { Component, createRef, type MouseEvent, type ReactNode } from "react";
import type { Hex } from "../shared/reading/ids.ts";
import { atEnd, follows } from "./follow.ts";
import type { Reveal } from "./reveal.ts";
import { holdSelection, keptSelection } from "./selection.ts";

export interface ScrollerProps {
  channel: Hex;
  /** The keys of the messages drawn, oldest first. */
  keys: readonly string[];
  reveal?: Reveal | undefined;
  onContextMenu(event: MouseEvent): void;
  children: ReactNode;
}

/** What is read of the list before a commit changes it. */
interface Kept {
  /** The first message in view, and how far under the list's top its text starts. */
  readonly anchor?: { readonly key: string; readonly offset: number } | undefined;
  /** Puts the selection back. */
  readonly selection?: (() => void) | undefined;
}

// What ends the hold on a thread's message. Never a `scroll`, which the hold makes itself.
const INPUTS = ["wheel", "pointerdown", "keydown"] as const;
const LISTEN = { capture: true, passive: true } as const;

const end = (list: Element): number => list.scrollHeight - list.clientHeight;

/** How far under the list's top `element` starts. */
const under = (element: Element, list: Element): number =>
  element.getBoundingClientRect().top - list.getBoundingClientRect().top;

// The text of a message, and not its row: the oldest row loses its day label and its head when one above joins it.
const textOf = (block: Element): Element => block.querySelector(".pd-msg-body") ?? block;

export class Scroller extends Component<ScrollerProps> {
  private readonly list = createRef<HTMLDivElement>();
  private readonly rows = createRef<HTMLDivElement>();
  /** The reader is at the end, where the list keeps them. */
  private following = true;
  /** The position last seen or set. */
  private lastTop = 0;
  /** The end as the size observer last read it. */
  private lastEnd = 0;
  /** The key of the thread's message the list holds at its top. */
  private revealing: string | undefined;
  private sizes: ResizeObserver | undefined;
  private unsubscribe: (() => void) | undefined;
  private release: (() => void) | undefined;

  override componentDidMount() {
    const list = this.list.current as HTMLDivElement;
    // The list too: a shorter window changes neither its content nor its position, and would hide the newest lines.
    this.sizes = new ResizeObserver(() => {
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
    // A message changed its place: older ones arrived above, or one went. One added at the end moves none, and a reader of a
    // typed word's growing answer is then left to the engine's anchoring.
    const moved = before.keys.some((key, at) => this.props.keys[at] !== key);
    return {
      anchor:
        moved && !this.following && this.revealing === undefined ? this.firstInView() : undefined,
      selection: keptSelection(this.list.current as HTMLDivElement),
    };
  }

  override componentDidUpdate(_: ScrollerProps, __: unknown, kept: Kept) {
    kept.selection?.();
    if (kept.anchor) this.hold(kept.anchor);
    else this.settle();
  }

  override componentWillUnmount() {
    this.sizes?.disconnect();
    this.unsubscribe?.();
    this.release?.();
    for (const input of INPUTS) removeEventListener(input, this.letGo, LISTEN);
  }

  private blocks(): HTMLElement[] {
    return [...(this.rows.current as HTMLDivElement).querySelectorAll<HTMLElement>(".pd-block")];
  }

  private block(key: string): HTMLElement | undefined {
    return this.blocks().find((block) => block.dataset.message === key);
  }

  private firstInView(): Kept["anchor"] {
    const list = this.list.current as HTMLDivElement;
    const { top } = list.getBoundingClientRect();
    const first = this.blocks().find(
      (block) => textOf(block).getBoundingClientRect().bottom > top + 0.5,
    );
    return first && { key: first.dataset.message as string, offset: under(textOf(first), list) };
  }

  private pin() {
    if (!this.following) return;
    const list = this.list.current as HTMLDivElement;
    list.scrollTop = list.scrollHeight;
    this.lastTop = list.scrollTop;
  }

  /** Puts the list where it is kept: at its end while following, or at the message it holds, when nothing is followed. */
  private settle() {
    this.toMessage();
    this.pin();
  }

  /** Puts the message of `anchor` back where it was, by what it moved: nothing, where the engine's anchoring already did. */
  private hold({ key, offset }: NonNullable<Kept["anchor"]>) {
    const list = this.list.current as HTMLDivElement;
    const block = this.block(key);
    if (!block) return;
    list.scrollTop += under(textOf(block), list) - offset;
    // The scroll event of this move comes before the size observer's: without both, a page taller than what lies under the
    // reader would read as the reader back at the end.
    this.lastTop = list.scrollTop;
    this.lastEnd = end(list);
  }

  /** Starts to hold the message `key` at the top. One the channel does not hold is let be. */
  private show(key: string | undefined) {
    if (key === undefined || !this.block(key)) return;
    this.revealing = key;
    this.following = false;
    for (const input of INPUTS) addEventListener(input, this.letGo, LISTEN);
    this.toMessage();
  }

  private toMessage() {
    if (this.revealing === undefined) return;
    const list = this.list.current as HTMLDivElement;
    const block = this.block(this.revealing);
    if (!block) return;
    list.scrollTop += under(block, list);
    this.lastTop = list.scrollTop;
  }

  private readonly letGo = () => {
    const list = this.list.current as HTMLDivElement;
    for (const input of INPUTS) removeEventListener(input, this.letGo, LISTEN);
    this.revealing = undefined;
    this.following = atEnd(list.scrollTop, end(list));
    this.lastTop = list.scrollTop;
    this.lastEnd = end(list);
  };

  private readonly scrolled = () => {
    // While a message is held, a scroll is the hold's own and says nothing of the reader.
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
        className="pd-list scroll"
        onScroll={this.scrolled}
        onContextMenu={this.props.onContextMenu}
      >
        <div ref={this.rows} className="pd-list-rows">
          {this.props.children}
        </div>
      </div>
    );
  }
}
