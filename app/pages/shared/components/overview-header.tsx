/** The header over a page that stands in the conversation's place, the sessions board or `Repositories`, as high as a channel's. */
import type { ReactNode } from "react";
import "./overview-header.css";

/** The page's name, and what stands after it; `className` is the page's own. */
export function OverviewHeader({
  className,
  name,
  children,
}: {
  className: string;
  name: string;
  children: ReactNode;
}) {
  return (
    <div className={`pd-overview-header ${className}`}>
      <h1>{name}</h1>
      {children}
    </div>
  );
}
