/**
 * A session's detail as it is drawn, on the board's row and in the list on `Running`. Each part's class is `block` and the part's name
 * (`-lead`, `-notice`, `-names`, `-after`, `-subject`), which the host's stylesheet lays out. The words are an agent's: they reach the
 * page as React children.
 */
import { type CSSProperties, Fragment } from "react";
import { type Detail, detailParts } from "../../../../src/notification/request-detail.ts";

/** The parts of `detail` in the order they are read. */
export function DetailWords({ detail, block }: { detail: Detail; block: string }) {
  const parts = detailParts(detail);
  return parts.map((part, at) => {
    if (part.is === "lead") {
      return (
        <bdi key="lead" className={`${block}-lead`}>
          {`${part.text} `}
        </bdi>
      );
    }
    if (part.is === "notice") {
      const { fixed, names } = part.notice;
      return (
        <Fragment key="notice">
          <bdi className={`${block}-notice`}>{names === undefined ? fixed : `${fixed}:`}</bdi>
          {names !== undefined && (
            <bdi
              className={`${block}-names`}
              dir="ltr"
              style={{ "--pd-names": `${names.length}ch` } as CSSProperties}
            >
              {names}
            </bdi>
          )}
        </Fragment>
      );
    }
    if (part.is === "dot") {
      return (
        <span key="dot" className={`${block}-after`} aria-hidden="true">
          ·
        </span>
      );
    }
    return (
      <span
        key="subject"
        className={`${block}-subject`}
        data-mono={part.monospaced || undefined}
        // A tool's name that stands alone and is followed by what is left out.
        data-first={(at === 0 && parts.length > 1) || undefined}
      >
        <bdi dir={part.monospaced ? "ltr" : undefined}>{part.text}</bdi>
      </span>
    );
  });
}
