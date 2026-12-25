/**
 * The Relay pane: the relay this Mac talks to, its address with
 * Change, how the link stands, its key, and Pair again while another key answers.
 */
import { useEffect, useId, useRef, useState } from "react";
import type { Entered } from "../../host-interface.ts";
import { Button } from "../shared/components/button.tsx";
import { WithCommand } from "../shared/components/with-command.tsx";
import { useReadingState } from "../shared/reading/use-reading.ts";
import { ADDRESS_FORM, ADDRESS_RULE, NO_RELAY } from "../shared/sentences.ts";
import { PairAgainQuestion } from "../shell/other-key.tsx";
import { asksPairAgain, lightColour, lightWord } from "../sidebar/model/light.ts";
import { linkWarning } from "../updates/together.ts";
import { relayBehind } from "../updates/view.ts";
import { host } from "./host.ts";
import { Pane } from "./pane.tsx";
import { reading, useLink, useVersions } from "./source.ts";
import { botsByName, LinkNotice, RelayRow, RelayVersion, relaysOf } from "./updates.tsx";

const CANNOT_CHANGE = "Pardner cannot change the address now.";
const NOT_PAIRED = "Pardner could not pair this Mac again. Try again.";
const SILENT = "The relay does not report its version.";
const NOTE =
  "Each Mac keeps its own address. A bot reads RELAY_ADDRESS from its settings when it starts: change it there and restart the bot. Your recovery sheet shows the address it was printed with.";
/** The longest address `pairing:change-relay` takes. */
const MOST = 255;

/** The address in use with Change, which opens a field on it. The edit is this component's: it goes with the pane. */
function Address({ current }: { current: string }) {
  const [edit, setEdit] = useState<{ text: string; problem?: string }>();
  const [saving, setSaving] = useState(false);
  // Known at once, where `saving` waits for the next drawing.
  const busy = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const open = edit !== undefined;
  useEffect(() => {
    if (!open) return;
    field.current?.focus();
    field.current?.select();
  }, [open]);

  if (edit === undefined) {
    return (
      <div className="pd-settings-field">
        <h3>Address</h3>
        <div className="pd-settings-card pd-surface">
          <span className="pd-settings-value" data-value="address">
            {current}
          </span>
          <Button aria-label="Change the relay address" onClick={() => setEdit({ text: current })}>
            Change
          </Button>
        </div>
      </div>
    );
  }

  const { text, problem } = edit;
  const save = async () => {
    if (busy.current) return;
    // The host takes no request for these, and neither is an address.
    if (text === "" || text.length > MOST) return setEdit({ text, problem: ADDRESS_RULE });
    busy.current = true;
    setSaving(true);
    const answer = await host
      .changeRelay({ address: text })
      .catch((): Entered => ({ failed: CANNOT_CHANGE }));
    busy.current = false;
    setSaving(false);
    const refused = answer.refused && (answer.refused === "address" ? ADDRESS_RULE : CANNOT_CHANGE);
    const next = answer.failed ?? refused;
    setEdit(next === undefined ? undefined : { text, problem: next });
  };

  return (
    <form
      className="pd-settings-field"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      // Escape leaves the edit alone, and the window stays. While a change is asked it is the window's.
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing || busy.current) return;
        event.preventDefault();
        setEdit(undefined);
      }}
    >
      <h3>Address</h3>
      <input
        ref={field}
        type="text"
        className="pd-input pd-settings-input"
        aria-label="Relay address"
        aria-describedby={id}
        aria-invalid={problem === undefined ? undefined : true}
        autoComplete="off"
        spellCheck={false}
        readOnly={saving}
        value={text}
        onChange={(event) => setEdit({ ...edit, text: event.target.value })}
      />
      <p id={id} className={problem === undefined ? "pd-settings-hint" : "pd-settings-problem"}>
        {problem ?? ADDRESS_FORM}
      </p>
      <div className="pd-settings-actions">
        <Button
          aria-label="Cancel changing the address"
          disabled={saving}
          onClick={() => setEdit(undefined)}
        >
          Cancel
        </Button>
        <Button type="submit" kind="prominent" aria-label="Save the address" disabled={saving}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** `Pair again…` and its question, which goes with the button. */
function PairAgain({ onConfirm }: { onConfirm(): void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button aria-label="Pair this Mac again" onClick={() => setAsking(true)}>
        Pair again…
      </Button>
      <PairAgainQuestion
        open={asking}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          onConfirm();
        }}
      />
    </>
  );
}

/**
 * The version the relay reported, or that it reports none, and the notice when the bots are ahead of it; then the relay services that
 * run from a bot's copy, with the version each runs and where a newer one is updated: by hand.
 */
function RelayVersions() {
  const bots = useVersions()?.bots ?? [];
  const known = useReadingState(reading);
  const { relay } = useLink();
  const relays = relaysOf(botsByName(bots, known));
  // A relay row of a bot's copy that runs this relay's version and has a newer one says the same, by hand, in its own row: the notice is
  // not said twice. A row on another version may be another relay, and the notice stays for this one. A relay too old for the app is
  // said under State, with the same command: then neither the notice nor this relay's rows say it again.
  const tooOld = linkWarning(relay)?.update === "relay";
  const rowsSay = relays.some(
    ({ bot, relay: row }) => bot.newer !== undefined && row.version === relay?.version,
  );
  const behind = tooOld || rowsSay ? undefined : relayBehind(bots, relay?.version);
  return (
    <div className="pd-settings-field">
      <h3>Version</h3>
      {relay?.version !== undefined && <RelayVersion version={relay.version} />}
      {relay?.silent && (
        <p className="pd-devices-muted" data-value="relay-silent">
          {SILENT}
        </p>
      )}
      {behind !== undefined && (
        <p className="pd-devices-muted" data-value="relay-behind">
          <WithCommand sentence={behind} />
        </p>
      )}
      {relays.length === 0 && relay?.version === undefined && !relay?.silent && (
        <p className="pd-devices-muted">{NO_RELAY}</p>
      )}
      {relays.map(({ bot, relay: row }) => (
        <RelayRow
          key={`${bot.bot} ${row.name}`}
          bot={bot}
          relay={row}
          known={known}
          said={tooOld && row.version === relay?.version}
        />
      ))}
    </div>
  );
}

export function RelayPane() {
  const { light, reachable, relay } = useLink();
  const warning = linkWarning(relay);
  const [notPaired, setNotPaired] = useState(false);
  // A pair again that is taken ends the pairing, and the window with it.
  const pairAgain = () =>
    void host
      .pairAgain()
      .catch(() => false)
      .then((done) => setNotPaired(!done));
  return (
    <Pane title="Relay" subtitle="The relay this Mac talks to.">
      {relay && <Address current={relay.address} />}
      <div className="pd-settings-field">
        <h3>State</h3>
        <div className="pd-settings-card pd-surface">
          <span
            className="pd-settings-dot"
            style={{ background: `var(${lightColour(light, warning !== undefined)})` }}
            aria-hidden="true"
          />
          <span className="pd-settings-state">{lightWord(light)}</span>
          {asksPairAgain(light, reachable) && <PairAgain onConfirm={pairAgain} />}
        </div>
        <LinkNotice warning={warning} />
        {notPaired && <p className="pd-settings-problem">{NOT_PAIRED}</p>}
      </div>
      {relay && (
        <div className="pd-settings-field">
          <h3>Relay key</h3>
          <div className="pd-settings-card pd-surface">
            <span className="pd-settings-value" data-value="key">
              {relay.key}
            </span>
            <Button
              aria-label="Copy the relay key"
              onClick={() => void host.writeClipboard({ text: relay.key })}
            >
              Copy
            </Button>
          </div>
        </div>
      )}
      <RelayVersions />
      <p className="pd-settings-note">{NOTE}</p>
    </Pane>
  );
}
