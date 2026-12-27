/**
 * The repository view's tabs: the change requests in the host's word for them, `Issues` and `Commits`, each with its count, in a
 * selector.
 */
import { Selector } from "../column/selector.tsx";
import type { GithubTab } from "./list.ts";

const TITLES: Readonly<Record<Exclude<GithubTab, "pulls">, string>> = {
  issues: "Issues",
  commits: "Commits",
};

/** The lists the repository offers, with their counts. */
export function Tabs({
  tab,
  offered,
  changes,
  counts,
  onChange,
}: {
  tab: GithubTab;
  offered: readonly GithubTab[];
  /** The title of the change requests' tab. */
  changes: string;
  counts: Readonly<Record<GithubTab, number>>;
  onChange(tab: GithubTab): void;
}) {
  return (
    <div className="pd-github-tabs">
      <Selector
        label="List"
        options={offered.map((value) => ({
          value,
          title: value === "pulls" ? changes : TITLES[value],
          count: counts[value],
        }))}
        value={tab}
        onChange={onChange}
      />
    </div>
  );
}
