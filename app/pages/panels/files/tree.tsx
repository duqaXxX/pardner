/**
 * The tree's rows. A list may hold 20,000 files and a filter opens every folder, so only the rows on
 * screen, and a few past each end, are in the page: every row is `PITCH` high, which gives each its place with no measuring.
 */
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { shown } from "../../../../src/notification/marks.ts";
import { Pill } from "../../shared/components/pill.tsx";
import { byteSize } from "../../shared/files/rules.ts";
import { File, Folder, TreeFold } from "../../shared/icons.tsx";
import { Cut } from "../../shared/rows/call.tsx";
import type { TreeRow } from "./list.ts";

/** A row's 32 px and the 4 px under it (`files.css`). */
const PITCH = 36;
/** The rows kept past each end of the screen, so that Tab and a scroll find them there. */
const PAST = 10;

export interface RowActions {
  /** The label of a changed file. */
  readonly changed: string;
  ticked(row: TreeRow): boolean;
  tick(row: TreeRow, on: boolean): void;
  toggle(folder: string): void;
  open(row: TreeRow): void;
}

/** The size and class of a row's drawings; `files.css` paints them. */
const MARK = { className: "pd-files-icon", size: 14 };

function Row({ row, actions }: { row: TreeRow; actions: RowActions }) {
  const name = shown(row.name);
  const indent = { paddingLeft: 12 + 20 * row.depth };
  if (row.is === "folder")
    return (
      <button
        type="button"
        className="pd-files-row pd-files-folder"
        data-path={row.path}
        style={indent}
        aria-label={name}
        aria-expanded={row.open}
        onClick={() => actions.toggle(row.path)}
      >
        <TreeFold open={row.open} {...MARK} />
        <Folder {...MARK} />
        <Cut text={name} className="pd-files-label" />
      </button>
    );
  const ticked = actions.ticked(row);
  return (
    <div
      className="pd-files-row pd-files-file"
      data-path={row.path}
      data-ticked={ticked || undefined}
      style={indent}
    >
      <input
        type="checkbox"
        aria-label={`Add ${name} to message`}
        checked={ticked}
        onChange={(event) => actions.tick(row, event.target.checked)}
      />
      <File {...MARK} />
      <button
        type="button"
        className="pd-files-name"
        title={`Open ${name}`}
        onClick={() => actions.open(row)}
      >
        <Cut text={name} className="pd-files-label" />
      </button>
      {row.changed && <Pill tone="pending">{actions.changed}</Pill>}
      <span className="pd-files-size">{byteSize(row.size)}</span>
    </div>
  );
}

export function Tree({
  rows,
  actions,
  children,
}: {
  rows: readonly TreeRow[];
  actions: RowActions;
  /** What stands under the last row. */
  children?: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState({ top: 0, height: 0 });
  const measure = () => {
    const box = scroller.current;
    if (box) setScreen({ top: box.scrollTop, height: box.clientHeight });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: `measure` reads the box and nothing of the render
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(scroller.current as HTMLDivElement);
    return () => observer.disconnect();
  }, []);
  // The rows can be fewer than at the last scroll: the browser then moves the box back and says so.
  const first = Math.max(0, Math.min(Math.floor(screen.top / PITCH), rows.length - 1) - PAST);
  const end = Math.ceil((screen.top + screen.height) / PITCH) + PAST;
  return (
    <div ref={scroller} className="pd-files-tree scroll" onScroll={measure}>
      <div
        className="pd-files-rows"
        style={{ height: rows.length * PITCH, paddingTop: first * PITCH }}
      >
        {rows.slice(first, end).map((row) => (
          <Row key={row.id} row={row} actions={actions} />
        ))}
      </div>
      {children}
    </div>
  );
}
