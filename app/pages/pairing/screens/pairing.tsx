/**
 * The main window before this Mac is paired, or the phone before it is: the model's screen drawn, and its buttons
 * pressed. The screens are one form, so Return presses the screen's own button; they stay mounted through every phase but `paired`.
 */

import { type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { Device } from "../../../host-interface.ts";
import { Button } from "../../shared/components/button.tsx";
import { Logo } from "../../shared/logo.tsx";
import { createPairing, type Pairing, type PairingHost } from "../model/pairing.ts";
import { type Act, type Block, type Button as ScreenButton, screenOf } from "../model/screen.ts";
import type { EntryHost } from "../secret/entry-model.ts";
import { KeyEntry } from "../secret/key-entry.tsx";
import { RecoverySheet } from "../secret/sheet.tsx";
import type { SheetHost } from "../secret/sheet-model.ts";
import "../../form/form.css";
import "./pairing.css";

const ACTS: Record<Act, (pairing: Pairing, key?: string) => void> = {
  "open-first": (pairing) => pairing.openFirst(),
  "open-join": (pairing) => pairing.openJoin(),
  "open-recover": (pairing) => pairing.openRecover(),
  back: (pairing) => pairing.back(),
  "set-up": (pairing) => pairing.setUp(),
  join: (pairing) => pairing.join(),
  scan: (pairing) => pairing.scan(),
  share: (pairing) => pairing.share(),
  retype: (pairing) => pairing.retype(),
  cancel: (pairing) => pairing.cancel(),
  "erase-and-cancel": (pairing) => pairing.cancel(true),
  "keep-waiting": (pairing) => pairing.keepWaiting(),
  "pair-again": (pairing) => pairing.pairAgain(),
  retry: (pairing) => pairing.retry(),
  copy: (pairing) => pairing.copy(),
  recover: (pairing) => pairing.recover(),
  "keep-devices": (pairing) => pairing.keepDevices(),
  "remove-devices": (pairing) => pairing.removeDevices(),
  "devices-back": (pairing) => pairing.backToQuestion(),
  "keep-chosen": (pairing) => pairing.keepChosen(),
  "make-key": (pairing) => pairing.answerNewKey(true),
  "keep-key": (pairing) => pairing.answerNewKey(false),
  "another-key": (pairing) => pairing.anotherKey(),
  "quit-recovery": (pairing) => pairing.quitRecovery(),
  "earlier-key": (pairing) => pairing.earlierKey(),
  "ask-give-up": (pairing, key) => key !== undefined && pairing.askToGiveUp(key),
  "type-instead": (pairing) => pairing.typeInstead(),
  "give-up": (pairing) => pairing.giveUp(),
  "recovery-done": (pairing) => pairing.finishRecovery(),
};

function Input({ block, pairing }: { block: Extract<Block, { is: "field" }>; pairing: Pairing }) {
  const id = useId();
  const line = block.error ?? block.hint;
  return (
    <div className="pd-field-block">
      {block.title !== undefined && (
        <label htmlFor={id} className="pd-field-title">
          {block.title}
        </label>
      )}
      <input
        id={id}
        type={block.secret ? "password" : "text"}
        className={
          block.mono ? "pd-input pd-field-input pd-pairing-mono" : "pd-input pd-field-input"
        }
        aria-label={block.title === undefined ? block.label : undefined}
        aria-invalid={block.error === undefined ? undefined : true}
        aria-describedby={line === undefined ? undefined : `${id}-line`}
        placeholder={block.placeholder}
        autoComplete="off"
        spellCheck={false}
        value={block.value}
        onChange={(event) => pairing.edit(block.name, event.target.value)}
        onPaste={
          block.pastes &&
          ((event) => {
            if (pairing.paste(event.clipboardData.getData("text/plain"))) event.preventDefault();
          })
        }
      />
      {line !== undefined && (
        <p
          id={`${id}-line`}
          className={block.error === undefined ? "pd-field-hint" : "pd-pairing-error"}
        >
          {line}
        </p>
      )}
    </div>
  );
}

function Press({ button, pairing }: { button: ScreenButton; pairing: Pairing }) {
  return (
    <Button
      kind={button.prominent ? "prominent" : "plain"}
      type={button.submit ? "submit" : "button"}
      aria-label={button.label}
      disabled={button.disabled}
      // The form's own button is pressed by its submit, so that Return and a click are one.
      onClick={button.submit ? undefined : () => ACTS[button.act](pairing, button.key)}
    >
      {button.text}
    </Button>
  );
}

function Part({ block, pairing }: { block: Block; pairing: Pairing }) {
  switch (block.is) {
    case "text":
      return block.tone === "heading" ? (
        <h2 className="pd-pairing-heading">{block.text}</h2>
      ) : (
        <p className={`pd-pairing-${block.tone}`}>{block.text}</p>
      );
    case "field":
      return <Input block={block} pairing={pairing} />;
    case "buttons":
      return (
        <div
          className={
            block.line !== undefined
              ? "pd-pairing-choice"
              : block.wide
                ? "pd-pairing-actions pd-pairing-wide"
                : "pd-pairing-actions"
          }
        >
          {block.buttons.map((button) => (
            <Press key={button.act} button={button} pairing={pairing} />
          ))}
          {block.line !== undefined && <p className="pd-pairing-line">{block.line}</p>}
        </div>
      );
    case "warning":
      return (
        <div className="pd-pairing-warning">
          <Parts blocks={block.blocks} pairing={pairing} />
        </div>
      );
    case "card":
      return (
        <div className="pd-pairing-card pd-surface">
          <Parts blocks={block.blocks} pairing={pairing} />
        </div>
      );
    case "string":
      return (
        <textarea
          className="pd-pairing-string pd-surface"
          aria-label={block.label}
          readOnly
          rows={5}
          spellCheck={false}
          value={block.text}
        />
      );
    case "device":
      return (
        <div className="pd-pairing-device">
          {block.name !== "" && (
            <p className="pd-pairing-name">
              “<bdi>{block.name}</bdi>”
            </p>
          )}
          <p className="pd-pairing-short">{block.shortForm}</p>
          <p className="pd-pairing-line">{block.check}</p>
        </div>
      );
    case "tick":
      return (
        <label className="pd-recovery-tick">
          <input
            type="checkbox"
            checked={block.ticked}
            aria-label={block.label}
            onChange={() => pairing.tick(block.id)}
          />
          <span className="pd-pairing-kind">{block.kind}</span>
          <span className="pd-pairing-short">{block.shortForm}</span>
          <span className="pd-pairing-line">{block.entry}</span>
          {block.note !== undefined && <span className="pd-pairing-line">{block.note}</span>}
        </label>
      );
  }
}

/**
 * A field is known by its name, so that its element stays while lines come and go around it, and a card or a ticked row by its key,
 * so that no focus moves to another key's button or another device's box; the other blocks by their place.
 */
const Parts = ({ blocks, pairing }: { blocks: readonly Block[]; pairing: Pairing }) =>
  blocks.map((block, at) => (
    <Part
      key={
        block.is === "field"
          ? block.name
          : block.is === "card"
            ? block.key
            : block.is === "tick"
              ? block.id
              : at
      }
      block={block}
      pairing={pairing}
    />
  ));

export function PairingScreens({
  host,
  link,
  device,
  head,
  foot,
}: {
  host: PairingHost & SheetHost & EntryHost;
  link: Parameters<typeof createPairing>[1];
  /** The phone's form of the screens: its words, and no first device or recovery. */
  device?: Device;
  /** Over the screen: the iPhone's way to another person. */
  head?: ReactNode;
  /** Under the screen: the Mac's way to another person. */
  foot?: ReactNode;
}) {
  const [pairing] = useState(() => createPairing(host, link, device));
  useEffect(() => pairing.follow(), [pairing]);
  const state = useSyncExternalStore(pairing.subscribe, pairing.get);
  const screen = screenOf(state, device);
  const submit = screen.blocks
    .flatMap((block) => (block.is === "buttons" ? block.buttons : []))
    .find((button) => button.submit);
  const form = useRef<HTMLFormElement>(null);
  // A screen with fields opens with the first one focused.
  const first = screen.blocks.find((block) => block.is === "field")?.name;
  useEffect(() => {
    if (first !== undefined) form.current?.querySelector("input")?.focus();
  }, [first]);
  // The end of a recovery has no field: its button takes the focus, so that Return presses it.
  useEffect(() => {
    if (screen.is !== "recovery-done") return;
    const done = form.current?.querySelector<HTMLButtonElement>('button[type="submit"]');
    done?.focus();
    // A click on the words leaves the focus on the page: Return still presses the one button.
    const onKey = ({ key, target }: KeyboardEvent) => {
      if (key === "Enter" && target === document.body) done?.click();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [screen.is]);
  return (
    <div className="pd-gate" data-phase={state.link.phase.is}>
      {head}
      <div className="pd-gate-body scroll">
        <form
          ref={form}
          className="pd-pairing"
          onSubmit={(event) => {
            event.preventDefault();
            if (submit && !submit.disabled) ACTS[submit.act](pairing);
          }}
        >
          {screen.mark && (
            <div className="pd-pairing-mark">
              <span aria-hidden="true">
                <Logo size={32} />
              </span>
              Pardner
            </div>
          )}
          <h1>{screen.title}</h1>
          <Parts key={screen.is} blocks={screen.blocks} pairing={pairing} />
          {screen.is === "recovery-type-key" && <KeyEntry host={host} />}
        </form>
      </div>
      {foot}
      {state.link.phase.is === "sheet" && (
        <RecoverySheet
          host={host}
          context={state.link.phase.context}
          recovering={state.link.phase.recovering === true}
        />
      )}
    </div>
  );
}
