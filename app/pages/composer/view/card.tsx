/**
 * The composer's card, under the card of a word's answer when there is one: the notice, the formatting row, the attachments, a panel's ticked items, then `+`, the field's place and the other
 * buttons, under the line that says why the composer takes no text and the bot list. While the text fits one line they are one row; a text
 * that needs more takes the card's width, with a rule and the buttons under it, until the field is empty. The document reads in the order
 * the card is drawn: `+` stands before the field on the one line and after it under it, and the iPhone app's card is the field, then its
 * toolbar. React renders the card around an empty host element and never writes its children: the field's own code does, through the
 * place's `FieldPart` (plan 12.6), which also answers the tools that need the field.
 */
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { shown } from "../../../../src/notification/marks.ts";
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
import { availabilityOf, disabledLine } from "../model/availability.ts";
import { envOf, isPicking, matches, mentionOff } from "../model/bots.ts";
import { UNSENT_NOTICE } from "../model/notice.ts";
import { canSend } from "../model/send.ts";
import { heldLine, sendHint } from "../model/window.ts";
import { type AddEntry, AddMenu } from "./add-menu.tsx";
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
  /** The iPhone app's card: its field always stands over the buttons, and `+` attaches a file at once. */
  phone?: boolean;
}

/** The height of the field's place over which it holds more than the one line of the row (its line of 22 px and 3 px of padding each side). */
const ONE_LINE = 36;

/**
 * Whether the field has outgrown the one line it shares with the buttons: from the first time its place is taller, until the draft is
 * empty. A field with no text is one line, its words or its guess cut (`chips.css`). Told apart by `of`, the place's controller, since
 * one card draws one place after another.
 */
function useOutgrown(
  host: RefObject<HTMLDivElement | null>,
  of: object,
  empty: boolean,
  always: boolean,
): boolean {
  const [outgrown, setOutgrown] = useState<object>();
  useEffect(() => {
    const element = host.current;
    if (always || !element) return;
    const watch = new ResizeObserver(() => {
      if (element.getBoundingClientRect().height > ONE_LINE) setOutgrown(of);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [host, of, always]);
  useEffect(() => {
    if (empty) setOutgrown(undefined);
  }, [empty]);
  return always || (outgrown === of && !empty);
}

/**
 * Moves `+` to where the card's shape draws it: before the field on the one line, after it under it. `moveBefore` keeps its focus and its
 * open menu, which a node React moves or mounts anew loses, and the field, which has the caret, never moves. The iPhone app's card has
 * no `+`, and its WebKit no `moveBefore`.
 */
function useAddPlace(row: RefObject<HTMLDivElement | null>, grown: boolean): void {
  useLayoutEffect(() => {
    const part = (name: string) => row.current?.querySelector(`:scope > .${name}`);
    const add = part("pd-add-anchor");
    const next = part(grown ? "pd-composer-end" : "pd-composer-field");
    if (add && next) row.current?.moveBefore(add, next);
  }, [row, grown]);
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

/** The line that heads what the composer shows over itself, a notice or a word's answer, with the button that closes it. `keyboard` tells a close made with Enter or Space from a click. */
export function Notice({
  label,
  children,
  onClose,
}: {
  label: string;
  children: ReactNode;
  onClose(keyboard: boolean): void;
}) {
  return (
    <div className="pd-composer-notice">
      {children}
      {/* A click made by the keyboard has no click count. */}
      <button
        type="button"
        aria-label={label}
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
  phone = false,
}: ComposerProps) {
  const draws = (tool: ComposerTool) => tools?.has(tool) ?? true;
  const state = useComposer(controller);
  const { AnswerCard } = controller;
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
  // A place that no composer draws any more forgets its word's answer.
  useEffect(() => controller.shown(), [controller]);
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
  // A thread's `@` is plain text, so only a channel's composer opens the bot list.
  const off = mentionOff(typing, env);
  // The iPhone has no pointer to ask a reason with: there an `@` that is off in a channel is plain disabled.
  const noMention = phone && !thread && off !== undefined ? "" : off;
  const sendsNew = controller.sendsNew && state.refs !== undefined;
  // `Send in a new thread` takes a row of its own width, which the one line has not.
  const grown = useOutgrown(host, controller, state.text === "", phone || inWindow || sendsNew);
  const toolsRef = useRef<HTMLDivElement>(null);
  useAddPlace(toolsRef, grown);
  const openWindow = ready && expand ? () => expand() : undefined;
  const entries: AddEntry[] = [
    ...(draws("attach")
      ? [{ label: "Attach a file", icon: <Doc />, onSelect: () => field.attach() }]
      : []),
    ...(draws("emoji")
      ? [
          {
            label: "Emoji",
            icon: <Emoji />,
            onSelect: () => {
              // The palette types into the field, which takes the keyboard first.
              field.focus();
              void controller.emoji();
            },
          },
        ]
      : []),
    ...(draws("video") ? [{ label: "Record a video", icon: <Video />, off: NOT_YET.video }] : []),
    ...(draws("audio")
      ? [{ label: "Record an audio message", icon: <Mic />, off: NOT_YET.audio }]
      : []),
    // The window's own field has nothing to open.
    ...(!inWindow && draws("window") && openWindow
      ? [
          {
            label: "Write in a window",
            icon: <Expand />,
            keys: "⌃G",
            rule: true,
            onSelect: openWindow,
          },
        ]
      : []),
  ];
  // The iPhone's `+` attaches a file at once and is the first of its toolbar; the desktop's opens a menu.
  const add = !phone && <AddMenu off={ready ? undefined : ""} entries={entries} />;
  // The button that had the focus goes with what it closes: after a key press the focus goes back to the field, and stays where it is
  // when the field has nothing to take it.
  const refocus = (keyboard: boolean) => {
    if (keyboard) host.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  };
  return (
    <div
      className="pd-composer"
      data-window={inWindow || undefined}
      data-phone={phone || undefined}
    >
      {state.answer && AnswerCard && (
        <AnswerCard
          answer={state.answer}
          bot={botShown(world, state.answer.bot)}
          onClose={(keyboard) => {
            controller.closeAnswer();
            refocus(keyboard);
          }}
        />
      )}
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
              label="Close notice"
              onClose={(keyboard) => {
                if (state.notice === undefined) controller.closeUpdate();
                else controller.closeNotice();
                refocus(keyboard);
              }}
            >
              <span className="pd-composer-notice-mark">
                <Warning />
              </span>
              <p>{words}</p>
            </Notice>
          )}
        </div>
        {/* A composer that is not ready is drawn dimmed; the notice above stays at full strength. */}
        <div className="pd-composer-body" data-ready={ready || undefined}>
          {state.formatting && (
            <FormattingRow part={field} view={view} off={ready ? undefined : ""} />
          )}
          <Attachments controller={controller} field={field} />
          <ReferenceChips controller={controller} />
          <div ref={toolsRef} className="pd-composer-tools" data-grown={grown || undefined}>
            {/* React keeps one order and never moves these: `useAddPlace` moves `+` alone. */}
            {add}
            <FieldHost part={field} host={host} zone={cardRef} onBlur={controller.flush} />
            <div className="pd-composer-end" role="toolbar" aria-label="Message tools">
              {phone && draws("attach") && (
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
              {draws("mention") && (
                <Tool label="Mention a bot" off={noMention} onClick={() => field.mention()}>
                  <At />
                </Tool>
              )}
              {draws("commands") && (
                <Tool label="Commands" className="pd-commands" off={NOT_YET.commands}>
                  <span aria-hidden="true">/</span>
                  <span className="pd-commands-word">Commands</span>
                </Tool>
              )}
              {/* The mockup's `Send in a new thread`: only with ticked items, which name the bot of the new one. */}
              {sendsNew && (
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
              {inWindow && <span className="pd-composer-hint">{sendHint(true)}</span>}
              <button
                type="button"
                className="pd-send"
                aria-label="Send"
                // The key that sends, where there is one: on the iPhone Return makes a line.
                title={phone ? "Send" : sendHint(inWindow)}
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
