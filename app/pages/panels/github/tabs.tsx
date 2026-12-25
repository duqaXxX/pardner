/**
 * The GitHub panel's tabs: `Pull requests`, `Issues` and `Commits`, each with its count, in the panel's
 * selector. Where the row with the counts does not fit between the panel's margins, every count is left out.
 */
import { useLayoutEffect, useRef } from "react";
import { Selector } from "../column/selector.tsx";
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
      <Selector
        ref={row}
        label="List"
        options={TABS.map(([value, title]) => ({ value, title, count: counts[value] }))}
        value={tab}
        onChange={onChange}
      />
    </div>
  );
}
