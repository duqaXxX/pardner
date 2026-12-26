/**
 * The parts of a head's first row (#618, decision 14), which the thread's head and the right column's head of a view with no thread
 * (`panels/column/head.tsx`) are made of.
 */
import type { ReactNode } from "react";
import { useCutMark } from "../shared/cut.ts";
import "./head.css";

/**
 * What names the head (`children`), then `places` (`Go to`, the thread's status tag) and the icons' `groups`. Where the row has no
 * room, the places take a line of their own under the title (`head.css`).
 */
export function TitleRow({
  children,
  places,
  groups,
}: {
  children: ReactNode;
  places?: ReactNode;
  groups: ReactNode;
}) {
  return (
    <div className="pd-thread-title-row">
      <div className="pd-thread-lead">
        {children}
        <div className="pd-thread-places">{places}</div>
      </div>
      <div className="pd-thread-buttons">{groups}</div>
    </div>
  );
}

/** The session's title, the view's name or what `children` draws, on one line and whole in its tooltip `text`. */
export function HeadTitle({ text, children }: { text: string | undefined; children?: ReactNode }) {
  const ref = useCutMark<HTMLHeadingElement>();
  return (
    <h2 ref={ref} className="pd-thread-title pd-one-line" title={text}>
      {children ?? <bdi>{text}</bdi>}
    </h2>
  );
}
