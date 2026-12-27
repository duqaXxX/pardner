/**
 * The composer's card: the notice, the formatting row, the attachments, a panel's ticked items, the field's
 * place, a rule and the button row, under the line that says why the composer takes no text and the bot list. React renders the card around an empty host element and never
 * writes its children: the field's own code does, through the place's `FieldPart` (plan 12.6), which also answers the tools that need the field.
 */
import { type ReactNode, type RefObject, useEffect, useRef, useSyncExternalStore } from "react";
import { isPicture, referenceName } from "../../../composer-rules.ts";
import type { TickedItem } from "../../../host-interface.ts";
import { Button } from "../../shared/components/button.tsx";
import {
  ArrowUp,
  At,
  Close,
  CommitDot,
  Doc,
  Emoji,
  Expand,
  Format,
  IssueDot,
  Mic,
  Plus,
  PullRequest,
  Video,
  Warning,
} from "../../shared/icons.tsx";
import { shown } from "../../shared/markdown/marks.ts";
import { availabilityOf, disabledLine } from "../model/availability.ts";
import { canMention, envOf, isPicking, matches } from "../model/bots.ts";
import { UNSENT_NOTICE } from "../model/notice.ts";
import { canSend } from "../model/send.ts";
import { heldLine, sendHint } from "../model/window.ts";
import { BotList } from "./bot-list.tsx";
import { type Controller, draftOf, typingOf } from "./controller.ts";
import type { FieldPart } from "./field-part.ts";
import { FormattingRow } from "./formatting-row.tsx";
import { botShown } from "./hint.ts";
import { type Stores, useComposer, useWorld } from "./hooks.ts";
import { SessionSettings } from "./settings.tsx";
import { Tool } from "./tool.tsx";
import "../../shared/components/pill.css";
import "./composer.css";

/** A tool of the composer's row. Send is none, nor is the hint of the key that sends. */
export type ComposerTool =
  | "attach"
  | "formatting"
  | "emoji"
  | "mention"
  | "video"
  | "audio"
  | "commands"
  | "settings"
  | "window";

export interface ComposerProps {
  controller: Controller;
  stores: Stores;
  field: FieldPart;
  /** Opens the place's window; without it the button is off. */
  expand?: () => void;
  /** This is the composer's own window: the card fills it, Command-Return is the key that sends, and there is no window to open. */
  inWindow?: boolean;
  /** The tools of the row that are drawn; all when absent. */
  tools?: ReadonlySet<ComposerTool> | undefined;
}

const NOT_YET = {
  video: "Video messages are not available yet",
  audio: "Audio messages are not available yet",
  commands: "The list of commands is not available yet",
} as const;

function FieldHost({
  part,
  host,
  zone,
  onBlur,
}: {
  part: FieldPart;
  host: RefObject<HTMLDivElement | null>;
  /** The card: a file dropped anywhere on it is the field's (#553). */
  zone: RefObject<HTMLDivElement | null>;
  onBlur(): void;
}) {
  useEffect(
    () => part.mount(host.current as HTMLDivElement, zone.current ?? undefined),
    [part, host, zone],
  );
  // biome-ignore lint/a11y/noStaticElementInteractions: it only hears the field's blur, which the field's part owns
  return <div ref={host} onBlur={onBlur} className="pd-composer-field scroll" />;
}

/** What the field's part makes focusable inside its host: the one place the caret can go. */
const FOCUSABLE =
  'textarea, input, [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"])';

/** What the composer says over the field: why it refused the last action, that files were not sent, or a bot's update. `keyboard` tells a close made with Enter or Space from a click. */
function Notice({ text, onClose }: { text: string; onClose(keyboard: boolean): void }) {
  return (
    <div className="pd-composer-notice">
      <span className="pd-composer-notice-mark">
        <Warning />
      </span>
      <p>{text}</p>
      {/* A click made by the keyboard has no click count. */}
      <button
        type="button"
        aria-label="Close notice"
        title="Close"
        // A press takes no focus from the field, as a tool's: the caret stays where it was when the notice goes.
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => onClose(event.detail === 0)}
      >
        <Close />
      </button>
    </div>
  );
}

/** The button that removes an attachment (a file or an image) or a ticked item; a press takes no focus from the field. */
function RemoveButton({ name, onRemove }: { name: string; onRemove(): void }) {
  return (
    <button
      type="button"
      className="pd-remove"
      aria-label={`Remove ${name}`}
      title="Remove"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onRemove}
    >
      <Close />
    </button>
  );
}

/**
 * An image of the message: its thumbnail, or a blank tile when it has none or is still on its way (`adding`), with its number in the
 * row (the number the agent names it by) and, over the tile's corner, what removes it. The label names the file and the number once, for a
 * screen reader: the badge repeats the number for the eye only.
 */
function ImageTile({
  name,
  number,
  src,
  adding = false,
  remove,
}: {
  name: string;
  number: number;
  src?: string;
  adding?: boolean;
  remove?: ReactNode;
}) {
  const label = `${name}, number ${number}`;
  return (
    <span className="pd-composer-image" title={name} {...(adding && { "data-adding": "" })}>
      {src === undefined ? (
        <span className="pd-composer-image-blank" role="img" aria-label={label} />
      ) : (
        <img className="pd-composer-image-thumb" src={src} alt={label} draggable={false} />
      )}
      <span className="pd-badge pd-badge-neutral pd-composer-image-number" aria-hidden="true">
        {number}
      </span>
      {remove}
    </span>
  );
}

/**
 * What the message carries, above the field in one container: the images as tiles, then the other files as chips, each with a button that
 * removes it. An image still on its way has a tile of its own in the place it will take.
 */
function Attachments({ controller, field }: { controller: Controller; field: FieldPart }) {
  const { files } = useComposer(controller);
  const { adding } = useSyncExternalStore(field.subscribe, field.get);
  // `isPicture`: the held files that are images of the message, the ones the bot numbers; a TIFF or a HEIC the page could not read stays a chip.
  const images = files.filter(isPicture);
  const others = files.filter((file) => !isPicture(file));
  if (images.length + adding.length + others.length === 0) return null;
  return (
    <div className="pd-composer-files scroll">
      {images.map((file, at) => {
        const name = shown(file.name);
        return (
          <ImageTile
            key={file.id}
            name={name}
            number={at + 1}
            src={field.thumbnail(file)}
            remove={
              <RemoveButton name={name} onRemove={() => void controller.removeFile(file.id)} />
            }
          />
        );
      })}
      {adding.map((piece, at) => (
        <ImageTile
          // A file on its way has no id yet, and its place is its order.
          // biome-ignore lint/suspicious/noArrayIndexKey: the place of a file on its way is its order
          key={`adding-${at}`}
          name={shown(piece.name)}
          number={images.length + at + 1}
          adding
        />
      ))}
      {others.map((file) => {
        const name = shown(file.name);
        return (
          <span key={file.id} className="pd-file-chip">
            <span className="pd-file-chip-icon">
              <Doc />
            </span>
            <bdi className="pd-file-chip-name pd-one-line">{name}</bdi>
            <RemoveButton name={name} onRemove={() => void controller.removeFile(file.id)} />
          </span>
        );
      })}
    </div>
  );
}

const ITEM_ICONS = { path: Doc, pull: PullRequest, issue: IssueDot, commit: CommitDot } as const;

/** The items a panel ticked, above the field: what each is and its name, with the button that unticks it (`ReferenceChips`). */
function ReferenceChips({ controller }: { controller: Controller }) {
  const { refs } = useComposer(controller);
  if (!refs) return null;
  const chip = (item: TickedItem) => {
    const name = shown(referenceName(item));
    const Icon = ITEM_ICONS[item.is];
    return (
      // An item is held once: all it says is its identity.
      <span key={JSON.stringify(item)} className="pd-ref-chip">
        <Icon />
        <bdi className="pd-ref-name pd-one-line">{name}</bdi>
        <RemoveButton name={name} onRemove={() => controller.tick(refs.source, item, false)} />
      </span>
    );
  };
  return <div className="pd-composer-refs scroll">{refs.items.map(chip)}</div>;
}

export function Composer({
  controller,
  stores,
  field,
  expand,
  inWindow = false,
  tools,
}: ComposerProps) {
  const draws = (tool: ComposerTool) => tools?.has(tool) ?? true;
  const state = useComposer(controller);
  const world = useWorld(stores);
  const { place } = controller;
  const where = { place, ...world };
  const availability = availabilityOf(where);
  const ready = availability.is === "ready";
  const line = disabledLine(availability);
  const held = heldLine(state.held);
  const update = state.update && `${botShown(world, state.update.bot)} ${state.update.words}`;
  // The page's own notice covers what main holds, the files not sent before the update's words: each is closed by its own call.
  const words = state.notice?.text ?? (state.unsent ? UNSENT_NOTICE : update);
  const thread = place.thread !== undefined;
  const typing = typingOf(state);
  const env = envOf(where);
  const view = useSyncExternalStore(field.subscribe, field.get);
  // Uncommitted text of an input method is not sent: Send is off while the field holds some, while a file is read and while the bot list is open (Return picks there).
  const sendOn =
    !state.sending &&
    !view.composing &&
    !view.reading &&
    canSend(
      {
        place,
        reading: world.reading,
        devices: world.devices,
        busy: { picking: isPicking(typing, env) },
      },
      draftOf(state),
    );
  // The window opens with the caret in the field: the owner types at once. Once, when the place has
  // loaded and the composer is ready, since the field is not editable before (a later change of state moves no caret).
  const focused = useRef(false);
  useEffect(() => {
    if (!inWindow || focused.current || !state.loaded || !ready) return;
    focused.current = true;
    field.focus();
  }, [inWindow, state.loaded, ready, field]);
  // The page's last text goes to the main process when the page is hidden or leaves, not a frame later.
  useEffect(() => {
    const hidden = () => document.visibilityState === "hidden" && controller.flush();
    const leave = () => controller.flush();
    addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [controller]);
  const host = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  return (
    <div className="pd-composer" data-window={inWindow || undefined}>
      {isPicking(typing, env) && (
        <BotList
          choices={matches(typing, env)}
          index={state.picker.index}
          reading={world.reading}
          onPick={(bot) => {
            controller.pick(bot);
            field.focus();
          }}
        />
      )}
      {line !== undefined && <p className="pd-composer-line">{line}</p>}
      {held !== undefined && (
        <p className="pd-composer-line" role="status">
          {held}
        </p>
      )}
      <div ref={cardRef} className="pd-composer-card">
        {/* The region is there before a notice, so that a screen reader holds it when the words come; `key` puts the same words in again. */}
        <div role="status">
          {words !== undefined && (
            <Notice
              key={state.notice?.count ?? (state.unsent ? "unsent" : "update")}
              text={words}
              onClose={(keyboard) => {
                if (state.notice === undefined) controller.closeUpdate();
                else controller.closeNotice();
                // The button that had the focus goes with the notice: after a key press the focus goes back to the field, and stays where it is when the field has nothing to take it.
                if (keyboard) host.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
              }}
            />
          )}
        </div>
        {/* A composer that is not ready is drawn dimmed; the notice above stays at full strength. */}
        <div className="pd-composer-body" data-ready={ready || undefined}>
          {state.formatting && (
            <FormattingRow part={field} view={view} off={ready ? undefined : ""} />
          )}
          <Attachments controller={controller} field={field} />
          <ReferenceChips controller={controller} />
          <FieldHost part={field} host={host} zone={cardRef} onBlur={controller.flush} />
          <div className="pd-composer-tools" role="toolbar" aria-label="Message tools">
            {draws("attach") && (
              <Tool
                label="Attach a file"
                off={ready ? undefined : ""}
                onClick={() => field.attach()}
              >
                <Plus />
              </Tool>
            )}
            {draws("formatting") && (
              <Tool
                label="Formatting"
                title={state.formatting ? "Hide formatting" : "Show formatting"}
                chosen={state.formatting}
                onClick={() => controller.toggleFormatting()}
              >
                <Format />
              </Tool>
            )}
            {draws("emoji") && (
              <Tool
                label="Emoji"
                off={ready ? undefined : ""}
                onClick={() => {
                  // The palette types into the field, which takes the keyboard first.
                  field.focus();
                  void controller.emoji();
                }}
              >
                <Emoji />
              </Tool>
            )}
            {/* A thread's `@` is plain text, so only a channel's composer opens the bot list. */}
            {draws("mention") && (
              <Tool
                label="Mention a bot"
                off={
                  thread ? "In a thread, @ is plain text" : canMention(typing, env) ? undefined : ""
                }
                onClick={() => field.mention()}
              >
                <At />
              </Tool>
            )}
            {draws("video") && (
              <Tool label="Record a video" off={NOT_YET.video}>
                <Video />
              </Tool>
            )}
            {draws("audio") && (
              <Tool label="Record an audio message" off={NOT_YET.audio}>
                <Mic />
              </Tool>
            )}
            {draws("commands") && (
              // biome-ignore lint/a11y/useSemanticElements lint/a11y/useFocusableInteractive: a button that cannot be pressed yet is no button the keyboard reaches; its word is for the eye and its reason for the pointer
              <span
                className="pd-commands"
                title={NOT_YET.commands}
                aria-label="Commands"
                aria-disabled="true"
                role="button"
              >
                <span aria-hidden="true">/</span>
                <span className="pd-commands-word">Commands</span>
              </span>
            )}
            {/* The right of the row stays together: where the row has not the room it wraps as a whole, Send at its right. */}
            <div className="pd-composer-end">
              {/* The mockup's `Send in a new thread`: only with ticked items, which name the bot of the new one. */}
              {controller.sendsNew && state.refs !== undefined && (
                <Button
                  disabled={!sendOn}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void controller.sendNew()}
                >
                  Send in a new thread
                </Button>
              )}
              {thread && draws("settings") && (
                <SessionSettings where={where} controller={controller} />
              )}
              <span className="pd-composer-hint">{sendHint(inWindow)}</span>
              {/* The window's own field has nothing to open. */}
              {!inWindow && draws("window") && (
                <Tool
                  label="Write in a window (⌃G)"
                  off={ready && expand ? undefined : ""}
                  onClick={expand && (() => expand())}
                >
                  <Expand />
                </Tool>
              )}
              <button
                type="button"
                className="pd-send"
                aria-label="Send"
                title="Send"
                disabled={!sendOn}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void controller.send()}
              >
                <ArrowUp />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
