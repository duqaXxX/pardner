/**
 * The persons' menu (persons design, P7): a popover over the person's row, drawn in the page since the system's menu draws no picture.
 * The browser opens and closes it (`popoverTarget`, a press outside) and gives the focus back to the row. Each person is a
 * radio item, checked for the one in use, with a `…` that pops the system's menu as a sidebar row's does; then `Add person…` and
 * `Profile…` where the row offers them. A pairing screen's row is here too: the way back to another person.
 * A person's mark and lines, the words of a removal, adding and removing and what one says when it fails are the iPhone's too
 * (`../phone/persons.tsx`, `../phone/app.tsx`).
 */
import { type CSSProperties, type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import {
  type Device,
  type HostApi,
  type MenuItem,
  NOT_ADDED,
  NOT_REMOVED,
  type PersonRow,
  personLabel,
  staying,
} from "../../host-interface.ts";
import { Avatar } from "../shared/avatar.tsx";
import { chorded } from "../shared/chorded.ts";
import { Button } from "../shared/components/button.tsx";
import { Dialog } from "../shared/components/dialog.tsx";
import { menuStep } from "../shared/components/menu-step.ts";
import { Badge } from "../shared/components/pill.tsx";
import { Ellipsis, TickCard } from "../shared/icons.tsx";
import { usePopoverNames } from "../shared/popover-names.ts";
import { byKeyboard, type MenuPoint } from "../sidebar/keys.ts";
import { markWords, pressPerson, removable, waitingForOthers, wayBack } from "./model.ts";
import "../shared/components/menu.css";
import "./menu.css";

export type PersonsHost = Pick<HostApi, "switchPerson" | "addPerson" | "removePerson" | "popMenu">;

/** The entry of a row's own menu that removes the person from `device`. */
export const removeWords = (device: Device): string => `Remove from this ${device}…`;
const REMOVE_MENU: MenuItem[] = [{ is: "item", id: "remove", label: removeWords("Mac") }];

/** A person's mark: their picture or initial, and their number while they have no name. */
export function PersonMark({ row, size = 28 }: { row: PersonRow; size?: number }) {
  return (
    <Avatar
      name={personLabel(row)}
      pictures={row.picture && [row.picture]}
      size={size}
      symbol={row.name === undefined ? row.person : undefined}
    />
  );
}

/** A person's name and, under it, what is to say of them. */
export function PersonText({ row, device }: { row: PersonRow; device: Device }) {
  return (
    <span className="pd-persons-text">
      <bdi className="pd-one-line">{personLabel(row)}</bdi>
      {row.mark !== undefined && (
        <span className="pd-persons-mark" data-bad={row.mark !== "not-set-up" || undefined}>
          {markWords(row.mark, device)}
        </span>
      )}
    </span>
  );
}

/** The question before a removal. */
export const RemovalTitle = ({ row, device }: { row: PersonRow; device: Device }) => (
  <>
    Remove <bdi>{personLabel(row)}</bdi> from this {device}?
  </>
);

/** What a removal deletes, and what it leaves. */
export const RemovalText = ({ row, device }: { row: PersonRow; device: Device }) => (
  <>
    <p>
      <bdi>{personLabel(row)}</bdi>'s keys and messages on this {device} are deleted, with what was
      not sent yet.
    </p>
    {/* One removed from another device is in no list, and has that other device. */}
    {row.mark !== "removed" && (
      <p>
        If this {device} was paired, it stays in <bdi>{personLabel(row)}</bdi>'s list of devices
        until you remove it from another one, and if <bdi>{personLabel(row)}</bdi> has no other
        device, only the recovery key brings them back.
      </p>
    )}
  </>
);

/** What could not be done, as an alert says it. */
export interface Failure {
  title: string;
  body: ReactNode;
}

/** A removal of the person called `label` that did not end. */
export const notRemoved = (label: string): Failure => ({
  title: "Person not removed",
  body: (
    <>
      {NOT_REMOVED} <bdi>{label}</bdi>.
    </>
  ),
});

/** The alert of an add or a removal that failed, open while there is a `failure`. */
export function FailureAlert({
  failure,
  onClose,
}: {
  failure: Failure | undefined;
  onClose(): void;
}) {
  return (
    <Dialog
      open={failure !== undefined}
      role="alertdialog"
      title={failure?.title}
      confirmLabel="OK"
      cancelLabel={null}
      onConfirm={onClose}
      onCancel={onClose}
    >
      <p>{failure?.body}</p>
    </Dialog>
  );
}

/** Adding and removing a person, with the alert of one that fails, which the caller draws. */
export function usePersonActions(host: Pick<PersonsHost, "addPerson" | "removePerson">) {
  const [failure, setFailure] = useState<Failure>();
  return {
    add() {
      // A request that rejects is a switch that failed: the person was made, and their row is there.
      void host.addPerson().then(
        (made) => made || setFailure({ title: "Person not added", body: NOT_ADDED }),
        () => {},
      );
    },
    remove(row: PersonRow) {
      void host
        .removePerson({ person: row.person })
        .catch(() => setFailure(notRemoved(personLabel(row))));
    },
    alert: <FailureAlert failure={failure} onClose={() => setFailure(undefined)} />,
  };
}

/** The persons' row, whose press opens the menu of `rows`, and the menu's dialogs. */
export function PersonsMenu({
  rows,
  host,
  label,
  className,
  onProfile,
  children,
}: {
  rows: readonly PersonRow[];
  host: PersonsHost;
  /** What the row is called for a screen reader, before the count. */
  label: string;
  className: string;
  /** The person's own settings; absent, the menu holds the persons only, to switch among them. */
  onProfile?: () => void;
  /** The row's mark and name. */
  children: ReactNode;
}) {
  const { id, anchor } = usePopoverNames("persons");
  const menu = useRef<HTMLDivElement>(null);
  // What had the focus as the menu opened: a recovery key's field lets no press on the row take it.
  const focusedBefore = useRef<HTMLElement | null>(null);
  const [removal, setRemoval] = useState<PersonRow>();
  const actions = usePersonActions(host);
  const waiting = waitingForOthers(rows);
  const close = () => menu.current?.hidePopover();

  async function rowMenu(row: PersonRow, at?: MenuPoint) {
    const choice = await host.popMenu({ items: REMOVE_MENU, ...(at && { at }) });
    if (choice !== "remove") return;
    close();
    setRemoval(row);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (chorded(event)) return;
    const entries = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-entry]")];
    const focused = document.activeElement as HTMLElement;
    // A press leaves the focus on a row's `…`, which counts as its row.
    const row = focused.closest("[data-person]");
    const held = row?.querySelector<HTMLElement>("[data-entry]") ?? focused;
    const to = menuStep(event.key, entries.indexOf(held), entries.length);
    const { key, shiftKey } = event;
    if (key === "Escape") {
      // The menu's own: a screen's Escape, as the typing of a recovery key has, must not take it as well.
      event.stopPropagation();
      close();
    } else if (to !== undefined) entries[to]?.focus();
    else if (key === "Tab")
      return close(); // the key goes on from the person's row
    else if (key === "ArrowRight" || key === "ContextMenu" || (key === "F10" && shiftKey))
      // A click from here carries no pointer: the menu opens by the row.
      row?.querySelector<HTMLElement>(".pd-persons-more button")?.click();
    else return;
    event.preventDefault();
  }

  return (
    <>
      <button
        type="button"
        className={`pd-persons-trigger ${className}`}
        popoverTarget={id}
        aria-haspopup="menu"
        aria-label={waiting ? `${label}, ${waiting} waiting for other persons` : label}
        style={{ anchorName: anchor } as CSSProperties}
      >
        {children}
        {waiting > 0 && <Badge count={waiting} />}
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label="Persons"
        className="pd-persons scroll"
        style={{ positionAnchor: anchor } as CSSProperties}
        onBeforeToggle={(event) => {
          if (event.newState !== "open") return;
          const at = document.activeElement as HTMLElement | null;
          // The row's own focus is not taken back: a screen's Return presses its button only with the focus on no one.
          focusedBefore.current = at?.matches(".pd-persons-trigger") ? null : at;
        }}
        onToggle={(event) => {
          if (event.newState !== "open") {
            // A press outside leaves the focus on no one, or for one frame on an entry of the closed menu.
            const at = document.activeElement;
            if (at === document.body || event.currentTarget.contains(at))
              focusedBefore.current?.focus();
            return;
          }
          const box = event.currentTarget;
          (
            box.querySelector<HTMLElement>('[aria-checked="true"]') ??
            box.querySelector<HTMLElement>("[data-entry]")
          )?.focus();
        }}
        onKeyDown={onKeyDown}
      >
        {rows.map((row) => {
          const offered = onProfile !== undefined && removable(row, rows);
          const leaving = !staying(row);
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: the row's menu is also its `…` button's and its keys'
            <div
              key={row.person}
              className="pd-persons-row"
              data-row
              data-person={row.person}
              onContextMenu={(event) => {
                event.preventDefault();
                if (offered) void rowMenu(row);
              }}
            >
              <button
                type="button"
                role="menuitemradio"
                aria-checked={row.current === true}
                aria-disabled={leaving || undefined}
                data-entry
                tabIndex={-1}
                className="pd-menu-item pd-persons-person"
                onMouseEnter={(event) => event.currentTarget.focus()}
                onClick={() => pressPerson(row, host, close)}
              >
                <span className="pd-persons-tick" aria-hidden="true">
                  {row.current && <TickCard size={15} stroke={2.4} />}
                </span>
                <PersonMark row={row} />
                <PersonText row={row} device="Mac" />
                {row.waiting !== undefined && <Badge count={row.waiting} />}
              </button>
              {offered && (
                <span className="pd-persons-more">
                  <Button
                    kind="icon"
                    role="menuitem"
                    aria-label={`Actions for ${personLabel(row)}`}
                    aria-haspopup="menu"
                    tabIndex={-1}
                    onClick={(event) => void rowMenu(row, byKeyboard(event))}
                  >
                    <Ellipsis />
                  </Button>
                </span>
              )}
            </div>
          );
        })}
        {onProfile && (
          <>
            <button
              type="button"
              role="menuitem"
              data-entry="add"
              tabIndex={-1}
              className="pd-menu-item pd-persons-entry"
              onMouseEnter={(event) => event.currentTarget.focus()}
              onClick={() => {
                close();
                actions.add();
              }}
            >
              Add person…
            </button>
            <button
              type="button"
              role="menuitem"
              data-entry="profile"
              tabIndex={-1}
              className="pd-menu-item pd-persons-entry"
              onMouseEnter={(event) => event.currentTarget.focus()}
              onClick={() => {
                close();
                onProfile();
              }}
            >
              Profile…
            </button>
          </>
        )}
      </div>
      <Dialog
        open={removal !== undefined}
        destructive
        returnNeverConfirms
        role="alertdialog"
        title={removal && <RemovalTitle row={removal} device="Mac" />}
        confirmLabel="Remove"
        onConfirm={() => {
          if (!removal) return;
          setRemoval(undefined);
          actions.remove(removal);
        }}
        onCancel={() => setRemoval(undefined)}
      >
        {removal && <RemovalText row={removal} device="Mac" />}
      </Dialog>
      {actions.alert}
    </>
  );
}

/** The person's row at a pairing screen's foot while there is another person to go to: the persons only, to go back. */
export function PersonsFoot({ rows, host }: { rows: readonly PersonRow[]; host: PersonsHost }) {
  const current = wayBack(rows);
  if (current === undefined) return null;
  return (
    <div className="pd-persons-foot">
      <PersonsMenu rows={rows} host={host} label="Persons" className="pd-persons-gate">
        <PersonMark row={current} />
        <bdi className="pd-one-line">{personLabel(current)}</bdi>
      </PersonsMenu>
    </div>
  );
}
