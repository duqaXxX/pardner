import { Fragment, type ReactNode } from "react";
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

/** A channel's facts line (`channelFacts`): `lead` and the values of what new threads start with, else `text` whole. */
export function FactsLine({
  text,
  lead,
  values,
}: {
  text: string;
  lead: ReactNode;
  values: readonly string[];
}) {
  return values.length === 0 ? (
    text
  ) : (
    <>
      {lead} <FactValues values={values} />
    </>
  );
}
