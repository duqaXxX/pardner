/**
 * The frame Devices and Bots share: the header of the page shown, the add page that lets a device or a
 * bot in and the confirmation of a removal. On those two pages Escape goes back
 * and Return presses the page's button, as a default button does; a held Return presses nothing twice, so
 * that no device is added or removed unseen.
 */
import { type MouseEvent, type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import type { EntryPage } from "../../host-interface.ts";
import { chorded } from "../shared/chorded.ts";
import { Button } from "../shared/components/button.tsx";
import type { ReadingState } from "../shared/reading/reading.ts";
import { useReadingState } from "../shared/reading/use-reading.ts";
import { DeviceInfo } from "./device-parts.tsx";
import {
  canAdd,
  canConfirm,
  canSend,
  type DevicePane,
  type DevicesPaneState,
  pageIn,
  stepOf,
} from "./devices-model.ts";
import { model } from "./devices-source.ts";
import { choices, confirmLabel, entryWords, titleOf } from "./devices-words.ts";
import { host } from "./host.ts";
import { Pane } from "./pane.tsx";
import { reading, useLink } from "./source.ts";
import "./devices.css";

const CHOOSE =
  "Choose the devices you do not recognise. The one you clicked is chosen. Pardner removes it first, then the others, newest first.";

/** The text as a QR code, which the iPhone's first screen scans. */
function Scan({ png }: { png: Uint8Array }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([png.slice()], { type: "image/png" }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [png]);
  return url ? <img className="pd-devices-qr" src={url} alt="QR code of the text" /> : null;
}

/** The add page's own button at each step, which Return presses too. */
const NEXT: Partial<Record<NonNullable<EntryPage["step"]>, { label: string; act(): void }>> = {
  asked: { label: "Add", act: model.add },
  added: { label: "Done", act: model.back },
  connected: { label: "Done", act: model.back },
  "not-added": { label: "Start again", act: model.renew },
  ended: { label: "Make a new one", act: model.renew },
};
/** Return on a step with no button of its own. */
const nothing = () => {};

function AddPage({ state }: { state: DevicesPaneState }) {
  const { devices, owner, text, qr, code, refusal } = state;
  const { light } = useLink();
  const step = stepOf(state);
  const next = NEXT[step];
  const { lead } = entryWords(devices, owner, step);
  return (
    <>
      {lead !== undefined && <p className="pd-devices-muted">{lead}</p>}
      {/* The text is good only while the app is connected: the relay holds its record. */}
      {step === "open" && light !== "connected" && (
        <p className="pd-settings-problem">Your relay does not answer.</p>
      )}
      {step === "open" && light === "connected" && text !== undefined && (
        <>
          {qr && <Scan png={qr} />}
          <div className="pd-settings-card pd-surface">
            <span className="pd-settings-value pd-one-line pd-devices-text">{text}</span>
            <Button aria-label="Copy the text" onClick={() => void host.writeClipboard({ text })}>
              Copy
            </Button>
          </div>
          <p className="pd-devices-muted">Waiting for the new device</p>
        </>
      )}
      {step === "asked" && (
        <>
          <input
            type="text"
            className="pd-input pd-devices-code"
            aria-label="The code the new device shows"
            autoComplete="off"
            spellCheck={false}
            value={code}
            onChange={(event) => model.type(event.target.value)}
          />
          <p className="pd-settings-hint">
            If the new device shows no code, press Cancel and make a new text.
          </p>
        </>
      )}
      {refusal !== undefined && <p className="pd-settings-problem">{refusal}</p>}
      <div className="pd-settings-actions">
        {(step === "open" || step === "asked" || step === "ended") && (
          <Button onClick={model.back}>Cancel</Button>
        )}
        {next && (
          <Button
            kind="prominent"
            disabled={step === "asked" && !canSend(state)}
            onClick={next.act}
          >
            {next.label}
          </Button>
        )}
      </div>
    </>
  );
}

function RemovePage({ state, known }: { state: DevicesPaneState; known: ReadingState }) {
  const { devices, chosen, removalAsked, problem } = state;
  return (
    <>
      <p className="pd-devices-muted">{CHOOSE}</p>
      {choices(devices).map((row) => (
        <label key={row.id} className="pd-devices-choice pd-surface">
          <input
            type="checkbox"
            aria-label={`Remove ${titleOf(row, known)}`}
            checked={chosen.has(row.id)}
            disabled={removalAsked}
            onChange={() => model.toggle(row.id)}
          />
          <div>
            <DeviceInfo devices={devices} row={row} reading={known} />
          </div>
        </label>
      ))}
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
      if (event.key !== "Enter" || chorded(event)) return;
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

/** The Devices or the Bots pane: its list, which `list` draws, and the two pages opened from it. */
export function PagedPane(props: {
  pane: DevicePane;
  subtitle: string;
  /** The list header's button. */
  add: string;
  back: string;
  list(state: DevicesPaneState, known: ReadingState): ReactNode;
}) {
  const { pane, subtitle, add, back, list } = props;
  const state = useSyncExternalStore(model.subscribe, model.get);
  const known = useReadingState(reading);
  const page = pageIn(state, pane);
  // Another pane leaves the add page.
  useEffect(() => model.leave, []);
  const step = stepOf(state);
  usePageKeys(
    page === "list"
      ? undefined
      : page === "remove"
        ? model.confirmRemoval
        : (NEXT[step]?.act ?? nothing),
  );
  const title =
    page === "add"
      ? entryWords(state.devices, pane, step).title
      : page === "remove"
        ? "Remove devices"
        : pane;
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
