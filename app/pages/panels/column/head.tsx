/**
 * The right column's head (#618, decision 14): the icons of the views it offers, which the channel's header draws too, the head of a
 * view with no thread open (with one, the thread's head is the column's, `thread/head.tsx`), and the lines a panel writes under it.
 */
import type { ReactNode } from "react";
import { Button } from "../../shared/components/button.tsx";
import { CloseButton } from "../../shared/components/close-button.tsx";
import { FilesPanel, GithubPanel, Refresh } from "../../shared/icons.tsx";
import { HeadTitle, TitleRow } from "../../thread/title-row.tsx";
import type { Offered, Panel, Side } from "./side.ts";
import "./column.css";

const PANELS = [
  { panel: "files", title: "Files", label: "Files on the bot machine", Glyph: FilesPanel },
  {
    panel: "github",
    title: "GitHub",
    label: "GitHub pull requests, issues and commits",
    Glyph: GithubPanel,
  },
] as const;

/** The icon of each view the channel offers, the one of the view shown pressed. */
export function PanelButtons({
  offered,
  shown,
  onPanel,
}: {
  offered: Offered;
  shown: Side | undefined;
  onPanel(panel: Panel): void;
}) {
  return PANELS.filter(({ panel }) => offered[panel]).map(({ panel, label, Glyph }) => (
    <Button
      key={panel}
      kind="icon"
      aria-label={label}
      title={label}
      aria-pressed={shown === panel}
      data-view={panel}
      onClick={() => onPanel(panel)}
    >
      <Glyph size={16} stroke={1.5} />
    </Button>
  ));
}

/** The head of a view with no thread open: the view's name, the views' icons and the close button. */
export function ViewHead({
  view,
  views,
  onClose,
}: {
  view: Panel;
  views: ReactNode;
  onClose(): void;
}) {
  const name = PANELS.find(({ panel }) => panel === view)?.title;
  return (
    <div className="pd-thread-head">
      <TitleRow
        groups={
          <>
            <span className="pd-head-group">{views}</span>
            <span className="pd-head-group">
              <CloseButton label="Close the panel" onClose={onClose} />
            </span>
          </>
        }
      >
        <HeadTitle text={name} />
      </TitleRow>
    </div>
  );
}

/** A panel's `Refresh`, at the end of its lines. */
export function RefreshButton({ disabled, onRefresh }: { disabled: boolean; onRefresh(): void }) {
  return (
    <Button
      kind="icon"
      aria-label="Refresh"
      title="Refresh"
      disabled={disabled}
      onClick={onRefresh}
    >
      <Refresh size={13} stroke={1.6} />
    </Button>
  );
}

/** The muted lines of a panel under the column's head, with its own buttons at their end. */
export function PanelHead({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="pd-panel-head">
      <div className="pd-panel-meta">{children}</div>
      {actions}
    </div>
  );
}
