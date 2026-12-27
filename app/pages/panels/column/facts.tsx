/** The lines a panel writes under its head's row: the Files panel's and the repository view's. */
import type { ReactNode } from "react";
import { shown } from "../../../../src/notification/marks.ts";
import { ChevronDown } from "../../shared/icons.tsx";
import { useNow } from "../../shared/now.ts";
import { Cut } from "../../shared/rows/call.tsx";
import { updatedWords } from "./words.ts";
import "./column.css";

/** `Updated …`, drawn again each minute while there is a list. */
export function Age({ readAt }: { readAt: number }) {
  const now = useNow(60_000);
  return <span className="pd-files-age">{updatedWords(readAt, now)}</span>;
}

/**
 * The folder or repository, a second fact where there is one with the branch, and how old the list is.
 */
export function PanelFacts({
  name,
  onName,
  fact,
  branch,
  wrapName = (plain) => plain,
  beside,
  readAt,
}: {
  name: string | undefined;
  /** With it the name is a button that opens the menu of what it can be, under the point given. */
  onName?: ((at: { x: number; y: number }) => void) | undefined;
  fact: string | undefined;
  branch: string | undefined;
  /** Draws the name that opens no menu, given as it would stand. */
  wrapName?: ((name: ReactNode) => ReactNode) | undefined;
  /** Stands right after the name that opens a menu, on its line. */
  beside?: ReactNode;
  readAt: number | undefined;
}) {
  const named = name !== undefined && <Cut text={shown(name)} className="pd-files-name-of" />;
  const picker = onName && (
    <button
      type="button"
      className="pd-files-name-pick"
      aria-haspopup="menu"
      title="Choose a repository"
      onClick={(event) => {
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        onName({ x: Math.round(left), y: Math.round(bottom) });
      }}
    >
      {named}
      <ChevronDown />
    </button>
  );
  return (
    <div className="pd-files-meta">
      <div>
        {name !== undefined &&
          (picker ? (
            beside ? (
              <span className="pd-files-name-beside">
                {picker}
                {beside}
              </span>
            ) : (
              picker
            )
          ) : (
            wrapName(named)
          ))}
        {(fact !== undefined || branch !== undefined) && (
          <span className="pd-files-machine pd-one-line">
            {fact}
            {branch !== undefined && (
              <>
                {fact === undefined ? "branch " : " · branch "}
                <span className="pd-files-branch">{shown(branch)}</span>
              </>
            )}
          </span>
        )}
      </div>
      {readAt !== undefined && <Age readAt={readAt} />}
    </div>
  );
}
