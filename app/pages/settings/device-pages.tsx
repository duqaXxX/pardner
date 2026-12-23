/**
 * The frame Devices and Bots share: the header of the page shown, the add page and the
 * confirmation of a removal. On those two pages Escape goes back
 * and Return presses the page's button, as a default button does; a held Return presses nothing twice, so
 * that no device is added or removed unseen.
 */
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "../shared/components/button.tsx";
import type { ReadingState } from "../shared/reading/reading.ts";
import type { ReadingSnapshot } from "../shared/reading/store.ts";
import { useReading } from "../shared/reading/use-reading.ts";
import { DeviceInfo, Name } from "./device-parts.tsx";
import {
  canAdd,
  canConfirm,
  type DevicePane,
  type DevicesPaneState,
  pageIn,
} from "./devices-model.ts";
import { model } from "./devices-source.ts";
import {
  addHint,
  addIntro,
  choices,
  confirmLabel,
  kindName,
  soleWarning,
  titleOf,
} from "./devices-words.ts";
import { host } from "./host.ts";
import { Pane } from "./pane.tsx";
import { reading } from "./source.ts";
import "./devices.css";

const SOLE =
  "Only this device holds the keys to some earlier messages. If you remove it, only your recovery key will open them.";
const CHOOSE =
  "Choose the devices you do not recognise. The one you clicked is chosen. Pardner removes it first, then the others, newest first.";

/** One of the three values a new device is given, with Copy. */
function Value({ title, variable, value }: { title: string; variable: string; value: string }) {
  return (
    <div className="pd-settings-field">
      <h3>
        {title} ({variable})
      </h3>
      <div className="pd-settings-card">
        <span className="pd-settings-value">{value}</span>
        <Button
          aria-label={`Copy the ${title.toLowerCase()}`}
          onClick={() => void host.writeClipboard({ text: value })}
        >
          Copy
        </Button>
      </div>
    </div>
  );
}

/** The three values as a QR code, which the iPhone's join screen scans. */
function Scan({ png }: { png: Uint8Array }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([png.slice()], { type: "image/png" }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [png]);
  return (
    <div className="pd-settings-field">
      <h3>Scan with your iPhone</h3>
      {url && <img className="pd-devices-qr" src={url} alt="QR code of the three values" />}
    </div>
  );
}

function AddPage({ state }: { state: DevicesPaneState }) {
  const hint = useId();
  const { handoff, qr, pasted, candidate, refusal, owner, checking, addAsked } = state;
  const under = refusal?.field ? refusal.line : undefined;
  return (
    <>
      <p className="pd-devices-muted">{addIntro(owner)}</p>
      {handoff && (
        <>
          <Value title="Relay address" variable="RELAY_ADDRESS" value={handoff.relayAddress} />
          <Value title="Relay public key" variable="RELAY_KEY" value={handoff.relayKey} />
          <Value title="Person id" variable="RELAY_OWNER" value={handoff.person} />
        </>
      )}
      {/* Gone while a candidate is compared: the code has been scanned by then. */}
      {owner === "Devices" && !candidate && qr && <Scan png={qr.png} />}
      <div className="pd-settings-field">
        <h3>Pairing string</h3>
        <input
          type="text"
          className="pd-settings-input"
          aria-label="Pairing string"
          aria-describedby={hint}
          aria-invalid={under === undefined ? undefined : true}
          autoComplete="off"
          spellCheck={false}
          value={pasted}
          onChange={(event) => model.type(event.target.value)}
        />
        <p id={hint} className={under === undefined ? "pd-settings-hint" : "pd-settings-problem"}>
          {under ?? addHint(owner)}
        </p>
      </div>
      {refusal && !refusal.field && <p className="pd-settings-problem">{refusal.line}</p>}
      {candidate ? (
        <>
          <div className="pd-devices-candidate">
            <p className="pd-devices-title">
              <span className="pd-devices-kind">{kindName(candidate.kind)}</span>
              <Name name={candidate.name} quoted />
            </p>
            <p className="pd-devices-short">{candidate.shortForm}</p>
            <p>Check that the device shows this name and this short form</p>
          </div>
          <div className="pd-settings-actions">
            <Button aria-label="Cancel adding the device" onClick={model.back}>
              Cancel
            </Button>
            <Button
              kind="prominent"
              aria-label="Add this device"
              disabled={addAsked}
              onClick={model.confirmAdd}
            >
              Add
            </Button>
          </div>
        </>
      ) : (
        <div className="pd-settings-actions">
          <Button
            kind="prominent"
            aria-label="Check the pairing string"
            disabled={checking || addAsked || pasted === ""}
            onClick={model.check}
          >
            Check
          </Button>
        </div>
      )}
    </>
  );
}

function RemovePage({ state, known }: { state: DevicesPaneState; known: ReadingState }) {
  const { devices, chosen, removalAsked, problem } = state;
  const warning = soleWarning(state);
  return (
    <>
      <p className="pd-devices-muted">{CHOOSE}</p>
      {choices(devices).map((row) => (
        <label key={row.id} className="pd-devices-choice">
          <input
            type="checkbox"
            aria-label={`Remove ${titleOf(row, known)}`}
            checked={chosen.has(row.id)}
            disabled={removalAsked}
            onChange={() => model.toggle(row.id)}
          />
          <div>
            <DeviceInfo devices={devices} row={row} reading={known} />
            {row.onlyHolderEpochs > 0 && <p className="pd-devices-sole">{SOLE}</p>}
          </div>
        </label>
      ))}
      {warning !== undefined && (
        <div className="pd-devices-note">
          <p>{warning}</p>
        </div>
      )}
      {problem !== undefined && <p className="pd-settings-problem">{problem}</p>}
      <div className="pd-settings-actions">
        <Button aria-label="Cancel the removal" onClick={model.back}>
          Cancel
        </Button>
        <Button
          kind="prominent"
          aria-label="Remove the chosen devices"
          disabled={!canConfirm(state)}
          onClick={model.confirmRemoval}
        >
          {confirmLabel(chosen.size)}
        </Button>
      </div>
    </>
  );
}

/** The second click of a double click lands on what the first one put there: it presses nothing. */
function pressedOnce(event: MouseEvent): void {
  if (event.detail < 2) return;
  event.preventDefault();
  event.stopPropagation();
}

/** Escape and Return on the add page and the confirmation; `press` is the page's button, none on the list. */
function usePageKeys(press: (() => void) | undefined): void {
  useEffect(() => {
    if (press === undefined) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return;
      if (event.key === "Escape") {
        // The window hears it after the document, and stays.
        event.preventDefault();
        model.back();
        return;
      }
      if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.repeat) event.preventDefault();
      // A focused button is pressed by its own Return.
      else if (!(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        press();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [press]);
}

const all = (snapshot: ReadingSnapshot) => snapshot.reading;

/** The Devices or the Bots pane: its list, which `list` draws, and the two pages opened from it. */
export function PagedPane(props: {
  pane: DevicePane;
  subtitle: string;
  /** The list header's button, which is also the add page's title in Bots. */
  add: string;
  back: string;
  list(state: DevicesPaneState, known: ReadingState): ReactNode;
}) {
  const { pane, subtitle, add, back, list } = props;
  const state = useSyncExternalStore(model.subscribe, model.get);
  const known = useReading(reading, all);
  const page = pageIn(state, pane);
  // A change of pane drops nothing: an answer awaited reaches its form.
  useEffect(() => model.enter(pane), [pane]);
  usePageKeys(
    page === "list"
      ? undefined
      : page === "remove"
        ? model.confirmRemoval
        : state.candidate
          ? model.confirmAdd
          : model.check,
  );
  const title = page === "add" ? add : page === "remove" ? "Remove devices" : pane;
  return (
    <div className="pd-devices-pages" onClickCapture={pressedOnce}>
      <Pane
        title={title}
        {...(page === "list" && { subtitle })}
        // Keyed, so that the focus of one button is not handed to the other.
        action={
          page === "list" ? (
            <Button
              key="add"
              kind="prominent"
              aria-label={add}
              disabled={!canAdd(state)}
              onClick={() => model.showAdd(pane)}
            >
              {add}
            </Button>
          ) : (
            <Button key="back" aria-label={back} onClick={model.back}>
              Back
            </Button>
          )
        }
      >
        {page === "list" && list(state, known)}
        {page === "add" && <AddPage state={state} />}
        {page === "remove" && <RemovePage state={state} known={known} />}
      </Pane>
    </div>
  );
}
