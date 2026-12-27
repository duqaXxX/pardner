/**
 * The persons on the iPhone (persons design, P7 and P8): the picture of the person in use, and the sheet it opens. The sheet lists
 * the persons with a check on the one in use and no count, then `Add person…`; with two persons or more each row has a `…` with the
 * removal, which is asked before it is made. A pairing screen's sheet lists the persons alone: the way back to another one.
 */
import { useState } from "react";
import { type HostApi, type PersonRow, personLabel, staying } from "../../host-interface.ts";
import {
  PersonMark,
  PersonText,
  RemovalText,
  RemovalTitle,
  removeWords,
  type usePersonActions,
} from "../persons/menu.tsx";
import { pressPerson, removable, wayBack } from "../persons/model.ts";
import { Button } from "../shared/components/button.tsx";
import { Ellipsis, Plus, TickPhone } from "../shared/icons.tsx";
import { Sheet } from "./parts.tsx";

/** What the sheet shows: the persons, a row's own menu, or the question before a removal. */
type Shown = { is: "list" } | { is: "menu" | "removal"; person: string };

/** The picture of the person in use and the sheet it opens: the header's, and a pairing screen's way back. */
export function PhonePersons({
  rows,
  host,
  actions,
}: {
  rows: readonly PersonRow[];
  host: Pick<HostApi, "switchPerson">;
  /**
   * Adding and removing, held above the screens so that what fails is said over any of them. Absent on a pairing screen: the
   * picture is there while there is another person, and the sheet holds the persons only.
   */
  actions?: Pick<ReturnType<typeof usePersonActions>, "add" | "remove">;
}) {
  const [shown, setShown] = useState<Shown>();
  const current = actions ? rows.find((row) => row.current) : wayBack(rows);
  const close = () => setShown(undefined);
  // The row of a menu or a question; one that is gone meanwhile leaves the list.
  const row =
    shown && shown.is !== "list" ? rows.find((one) => one.person === shown.person) : undefined;
  const view = shown && (row ? shown.is : "list");

  const list = () => (
    <>
      <div className="phone-persons">
        {rows.map((one) => (
          <div key={one.person} className="phone-person-row" data-person={one.person}>
            <button
              type="button"
              className="phone-person"
              aria-current={one.current}
              aria-disabled={!staying(one) || undefined}
              onClick={() => pressPerson(one, host, close)}
            >
              <PersonMark row={one} size={34} />
              <PersonText row={one} device="iPhone" />
              {one.current && <TickPhone className="phone-glyph" size={16} />}
            </button>
            {actions && removable(one, rows) && (
              <button
                type="button"
                className="phone-person-more"
                aria-label={`Actions for ${personLabel(one)}`}
                onClick={() => setShown({ is: "menu", person: one.person })}
              >
                <Ellipsis size={20} />
              </button>
            )}
          </div>
        ))}
      </div>
      {actions && (
        <div className="phone-persons">
          <button
            type="button"
            className="phone-person-add"
            onClick={() => {
              close();
              actions.add();
            }}
          >
            <Plus size={18} />
            Add person…
          </button>
        </div>
      )}
    </>
  );

  return (
    <>
      {current && (
        <button
          type="button"
          className="phone-me"
          aria-label="Persons"
          aria-haspopup="dialog"
          onClick={() => setShown({ is: "list" })}
        >
          <PersonMark row={current} size={32} />
        </button>
      )}
      {view !== undefined && (
        <Sheet
          title={
            view === "list" || !row ? (
              "Persons"
            ) : view === "menu" ? (
              <bdi>{personLabel(row)}</bdi>
            ) : (
              <RemovalTitle row={row} device="iPhone" />
            )
          }
          onClose={close}
        >
          {view === "list" || !row ? (
            list()
          ) : view === "menu" ? (
            <button
              type="button"
              className="phone-action"
              data-destructive=""
              onClick={() => setShown({ is: "removal", person: row.person })}
            >
              {removeWords("iPhone")}
            </button>
          ) : (
            actions && (
              <div className="phone-removal">
                <RemovalText row={row} device="iPhone" />
                <Button
                  kind="prominent"
                  data-destructive=""
                  onClick={() => {
                    close();
                    actions.remove(row);
                  }}
                >
                  Remove
                </Button>
                <Button onClick={close}>Cancel</Button>
              </div>
            )
          )}
        </Sheet>
      )}
    </>
  );
}
