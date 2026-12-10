/**
 * What the Devices and Bots panes draw of a device (`NameText`, `DeviceInfo`, `DeviceFacts` and
 * `DeviceStatus` of `DevicesView.swift`). A name from another device is a text node of its own, between
 * its own quotes when it is a claim, apart from the app's words.
 */
import type { DeviceRow, DevicesState } from "../../host-interface.ts";
import { Pill } from "../shared/components/pill.tsx";
import { shown, shownInProse } from "../shared/markdown/marks.ts";
import { dateTime } from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import { Cut } from "../shared/rows/call.tsx";
import { BotMark } from "./bot-mark.tsx";
import type { DevicePane } from "./devices-model.ts";
import {
  adder,
  addingNote,
  isClaim,
  kindName,
  notice,
  removingNote,
  shownName,
} from "./devices-words.ts";
import { Laptop } from "./icons.tsx";

const TOGETHER =
  "This Mac read part of the log in one go, so some of the times below are one moment, not the moments the devices were added.";

/** A name on one line, cut in its middle and never at its closing quote. */
export function Name({ name, quoted }: { name: string; quoted: boolean }) {
  return (
    <span className="pd-devices-name">
      {quoted && <span>“</span>}
      <Cut className="pd-devices-cut" text={quoted ? shown(name) : shownInProse(name)} />
      {quoted && <span>”</span>}
    </span>
  );
}

interface Of {
  devices: DevicesState;
  row: DeviceRow;
  reading: ReadingState;
}

/** What the log and this Mac know of a device: its short form, who added it, its position and when it was first read. */
export function DeviceFacts({ devices, row, reading }: Of) {
  const who = adder(devices, row, reading);
  return (
    <div className="pd-devices-facts">
      <p className="pd-devices-short">{row.shortForm}</p>
      <p>
        {who && "words" in who && who.words}
        {who && "name" in who && (
          <>
            added by <Name name={who.name} quoted />,{" "}
          </>
        )}
        position {row.position}
      </p>
      {row.seenAt !== undefined && <p>seen by this Mac on {dateTime(row.seenAt)}</p>}
    </div>
  );
}

/** One device: its mark, its name or kind with what marks it out, and its facts. */
export function DeviceInfo(props: Of) {
  const { row, reading } = props;
  const name = shownName(row, reading);
  return (
    <div className="pd-devices-device">
      {row.kind === "bot" ? (
        <BotMark bot={row.id} reading={reading} size={32} name={name ?? kindName(row.kind)} />
      ) : (
        <span className="pd-devices-laptop" aria-hidden="true">
          <Laptop />
        </span>
      )}
      <div className="pd-devices-info">
        <div className="pd-devices-title">
          {name === undefined ? (
            <span>{kindName(row.kind)}</span>
          ) : (
            <Name name={name} quoted={isClaim(row, reading)} />
          )}
          {row.isThisMac && <Pill tone="good">This Mac</Pill>}
          {row.isEarlierKeys && <Pill tone="waiting">This Mac's earlier keys</Pill>}
          {name !== undefined && <Pill tone="neutral">{kindName(row.kind)}</Pill>}
          {row.addedWhileRemoving && <Pill tone="waiting">added while you were removing</Pill>}
        </div>
        <DeviceFacts {...props} />
      </div>
    </div>
  );
}

/** What a pane tells above its list: an act that did not end as asked, the removal and the add in progress, the times. */
export function Status(props: { devices: DevicesState; pane: DevicePane; reading: ReadingState }) {
  const { devices, pane, reading } = props;
  const told = notice(devices, pane, reading);
  const removing = removingNote(devices);
  const adding = addingNote(devices);
  return (
    <>
      {told && (
        <div className="pd-devices-alert">
          <p>{told.headline}</p>
          <p>
            {told.name === undefined ? (
              told.words
            ) : (
              <Name name={told.name} quoted={told.quoted === true} />
            )}
          </p>
          {told.detail !== undefined && <p>{told.detail}</p>}
        </div>
      )}
      {removing !== undefined && (
        <div className="pd-devices-note">
          <p>{removing}</p>
        </div>
      )}
      {adding && (
        <div className="pd-devices-note">
          <p>{adding.lead}</p>
          {adding.name !== undefined && (
            <p>
              <Name name={adding.name} quoted />
            </p>
          )}
          <p>Pardner waits until the log shows it.</p>
        </div>
      )}
      {devices.seenTogether && <p className="pd-settings-detail">{TOGETHER}</p>}
    </>
  );
}
