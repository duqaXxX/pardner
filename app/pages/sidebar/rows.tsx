/**
 * The list's items: a channel's row and a section's header, memoised on what they draw so that a delivery that changes nothing runs none
 * of them again, and the row of an empty section. Their wrapper carries the indent of their depth, which is theirs to take a drop on,
 * and is a `data-row` of the keyboard (`keys.ts`).
 */
import { type MouseEvent, memo } from "react";
import { Button } from "../shared/components/button.tsx";
import { Counting } from "../shared/components/counting.tsx";
import { Dot } from "../shared/components/dot.tsx";
import { Badge } from "../shared/components/pill.tsx";
import { Row } from "../shared/components/row.tsx";
import { Ellipsis, SideChevron } from "../shared/icons.tsx";
import type { Hex } from "../shared/reading/ids.ts";
import { type MenuPoint, menuPoint } from "./keys.ts";

const INDENT = 12; // per level of nested sections (`Sidebar.indent`)

/** The left padding of what stands `depth` sections deep. */
export const indent = (depth: number) => ({ paddingLeft: depth * INDENT });

/** What an item asks of the sidebar; the same object for the sidebar's life, or the memo would hold nothing. */
export interface ItemActions {
  choose(channel: Hex): void;
  fold(section: string): void;
  /** Pops the channel's menu, its `…` button's and its right click's alike; at `at` when the keyboard asked for it, else at the pointer. */
  channelMenu(channel: Hex, at?: MenuPoint): void;
  /** Pops the section's menu, its `…` button's and its right click's alike; at `at` when the keyboard asked for it, else at the pointer. */
  sectionMenu(section: string, at?: MenuPoint): void;
}

/** A click with no pointer behind it (Return or Space on a focused button) has no `detail`: the menu it asks for opens by its row. */
const byKeyboard = (event: MouseEvent<HTMLElement>): MenuPoint | undefined =>
  event.detail === 0 ? menuPoint(event.currentTarget) : undefined;

/** A channel's row at its depth, with its `…` button. */
export const ChannelItem = memo(function ChannelItem({
  id,
  name,
  chosen,
  waiting,
  counting,
  unread,
  depth,
  actions,
}: {
  id: Hex;
  name: string;
  chosen: boolean;
  waiting: number;
  counting: boolean;
  unread: boolean;
  depth: number;
  actions: ItemActions;
}) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the row's menu is also its `…` button's and its keys'
    <div
      data-row
      data-channel={id}
      style={indent(depth)}
      onContextMenu={(event) => {
        event.preventDefault();
        actions.channelMenu(id);
      }}
    >
      <Row
        name={name}
        chosen={chosen}
        waiting={waiting}
        counting={counting}
        unread={unread}
        nav={`channel:${id}`}
        onChoose={() => actions.choose(id)}
        action={
          <Button
            kind="icon"
            aria-label="Channel actions"
            aria-haspopup="menu"
            tabIndex={-1}
            onClick={(event) => actions.channelMenu(id, byKeyboard(event))}
          >
            <Ellipsis />
          </Button>
        }
      />
    </div>
  );
});

/** A section's header at its depth: the fold, its `…` button and, while folded, what it hides. */
export const SectionItem = memo(function SectionItem({
  id,
  name,
  depth,
  folded,
  waiting,
  counting,
  unread,
  actions,
}: {
  id: string;
  name: string;
  depth: number;
  folded: boolean;
  /** What the section hides while folded. */
  waiting: number | undefined;
  /** A channel it holds has a thread on its way. */
  counting: boolean;
  /** A reply not read is in a channel the folded section hides. */
  unread: boolean;
  actions: ItemActions;
}) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the header's menu is also its `…` button's and its keys'
    <div
      data-row
      data-section={id}
      style={indent(depth)}
      onContextMenu={(event) => {
        event.preventDefault();
        actions.sectionMenu(id);
      }}
    >
      <div className="pd-side-head">
        <button
          type="button"
          className="pd-side-fold"
          data-nav={`section:${id}`}
          tabIndex={-1}
          aria-label={`${folded ? "Unfold" : "Fold"} ${name}`}
          onClick={() => actions.fold(id)}
        >
          <SideChevron folded={folded} />
          <bdi className="pd-side-name pd-one-line">{name.toUpperCase()}</bdi>
        </button>
        <span className="pd-side-more">
          <Button
            kind="icon"
            aria-label="Section actions"
            aria-haspopup="menu"
            tabIndex={-1}
            onClick={(event) => actions.sectionMenu(id, byKeyboard(event))}
          >
            <Ellipsis />
          </Button>
        </span>
        {unread && <Dot label="Unread reply" />}
        {folded && (counting ? <Counting /> : waiting !== undefined && <Badge count={waiting} />)}
      </div>
    </div>
  );
});

/** What stands where a channel would in a section that holds neither a channel nor a section. */
export const EmptyRow = ({ section, depth }: { section: string; depth: number }) => (
  <div data-row data-empty={section} style={indent(depth)}>
    <div className="pd-side-empty" data-nav={`empty:${section}`} tabIndex={-1}>
      No channels
    </div>
  </div>
);
