/**
 * The Devices pane (P9 design 4.5): the Macs and iPhones that hold the person's
 * keys, and the pages that add one and remove some. The bots are the Bots pane's.
 */

import { Button } from "../shared/components/button.tsx";
import type { ReadingState } from "../shared/reading/reading.ts";
import { useHeld } from "../shared/use-held.ts";
import { PagedPane } from "./device-pages.tsx";
import { DeviceInfo, Status } from "./device-parts.tsx";
import { canRemove, type DevicesPaneState, ready } from "./devices-model.ts";
import { model, renameRefused } from "./devices-source.ts";
import { apps, titleOf } from "./devices-words.ts";
import { host } from "./host.ts";

/** Opens the form of this Mac's name over the window, which stays. */
const rename = (current: string | undefined) => {
  renameRefused.put(undefined);
  void host
    .openWindow({
      content: {
        kind: "form",
        form: { is: "rename", what: "device", ...(current !== undefined && { current }) },
      },
    })
    .catch(() => {});
};

function RenameRefused() {
  const refused = useHeld(renameRefused);
  return refused !== undefined && <p className="pd-settings-problem">{refused}</p>;
}

function AppList(state: DevicesPaneState, known: ReadingState) {
  const { devices } = state;
  const rows = apps(devices);
  return (
    <>
      <Status devices={devices} pane="Devices" reading={known} />
      {!ready(devices) && (
        <p className="pd-devices-muted">Pardner is still reading your devices.</p>
      )}
      {rows.length > 0 && (
        <div className="pd-surface">
          {rows.map((row) => (
            <div key={row.id} className="pd-devices-row">
              <DeviceInfo devices={devices} row={row} reading={known} />
              {row.isThisMac ? (
                <Button
                  aria-label="Rename this Mac"
                  disabled={!ready(devices)}
                  onClick={() => rename(row.label)}
                >
                  Rename…
                </Button>
              ) : (
                <Button
                  aria-label={`Remove ${titleOf(row, known)}`}
                  disabled={!canRemove(state, row)}
                  onClick={() => model.askRemoval(row.id, "Devices")}
                >
                  Remove
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      <RenameRefused />
    </>
  );
}

export const DevicesPane = () => (
  <PagedPane
    pane="Devices"
    subtitle="Every device that holds your keys."
    add="Add a device"
    back="Back to the devices"
    list={AppList}
  />
);
