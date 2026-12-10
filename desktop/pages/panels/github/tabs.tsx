/**
 * The GitHub panel's tabs (`GithubContent.tabs` of the Swift app): `Pull requests`, `Issues` and `Commits`, each with its count, in the look
 * of the panel's selector. Where the row with the counts does not fit between the panel's margins, every count is left out.
 */
import { useLayoutEffect, useRef } from "react";
import type { GithubTab } from "./list.ts";

const TABS: readonly (readonly [GithubTab, string])[] = [
  ["pulls", "Pull requests"],
  ["issues", "Issues"],
  ["commits", "Commits"],
];

/** `Pull requests`, `Issues`, `Commits`, with their counts where the row has room for them. */
export function Tabs({
  tab,
  counts,
  onChange,
}: {
  tab: GithubTab;
  counts: Readonly<Record<GithubTab, number>>;
  onChange(tab: GithubTab): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  // Measured with the counts drawn, at each change of the column's width and of what the row says.
  const fit = () => {
    const room = box.current;
    if (!room || !row.current) return;
    delete room.dataset.narrow;
    if (row.current.offsetWidth > room.clientWidth) room.dataset.narrow = "";
  };
  useLayoutEffect(fit);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `fit` reads the two refs alone
  useLayoutEffect(() => {
    const observer = new ResizeObserver(fit);
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={box} className="pd-github-tabs">
      {/* biome-ignore lint/a11y/useSemanticElements: a group of buttons, not a form's fields */}
      <div ref={row} className="pd-selector" role="group" aria-label="List">
        {TABS.map(([is, title]) => (
          <button type="button" key={is} aria-pressed={is === tab} onClick={() => onChange(is)}>
            {title}
            {counts[is] > 0 && <span className="pd-github-count">{counts[is]}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
