import { Fragment } from "react";
import "./fact-values.css";

/** What new threads start with, each fact a value of its own and a ` · ` between them: the text reads as the words joined. */
export function FactValues({ values }: { values: readonly string[] }) {
  return values.map((value, at) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the values are known by their place in the line
    <Fragment key={at}>
      {at > 0 && " · "}
      <span className="pd-fact-value">{value}</span>
    </Fragment>
  ));
}
