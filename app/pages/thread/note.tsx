/**
 * The thread's note in the head (thread fields design 7): the `ⓘ`, always there, and one popover with the note's field. What is typed is saved
 * when the owner leaves the field: a press outside, the `ⓘ`, the keyboard moving out, the window's blur, Cmd+Enter, or the head going. A save
 * goes through `channels:send` and the app's outbox; the popover comes back only when the relay or the link refuses it, and a refused note of
 * the thread is acknowledged. The field is the composer's, with its formatting row under it, and the note is its Markdown. The note is the
 * owner's text: it reaches the page as React children and as the text nodes the field draws, its hidden code points written as numbers where
 * it is read.
 */
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type ChannelsState, type HostApi, MAX_NOTE, type Sent } from "../../host-interface.ts";
import { createField, type Field } from "../composer/field/field.ts";
import type { Doc } from "../composer/field/model.ts";
import type { FieldView } from "../composer/view/field-part.ts";
import { FormattingRow } from "../composer/view/formatting-row.tsx";
import { Button } from "../shared/components/button.tsx";
import { shown } from "../shared/markdown/marks.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import {
  commitOf,
  type NoteOpen,
  type NoteView,
  noteMessage,
  noteMoved,
  noteView,
  refusedNotes,
  sendEnded,
  sentText,
  tooLong,
} from "./note.ts";
import "./note.css";

/** What the note needs of the window: the calls that send and acknowledge, and the link's channels, whose outbox holds a note on its way. */
export interface NoteSources {
  readonly host: Pick<HostApi, "send" | "acknowledgeUndelivered">;
  readonly link: {
    get(): { readonly channels?: ChannelsState | undefined };
    subscribe(listener: () => void): () => void;
  };
}

type Edit = Extract<NoteOpen, { is: "edit" }>;
type Trigger = Parameters<typeof commitOf>[2];

/** The note of the head's thread, the popover's state, and its moves. */
export interface ThreadNoteState {
  readonly view: NoteView | undefined;
  readonly open: NoteOpen | undefined;
  /** The `ⓘ`: a press or the keyboard on it leaves nothing, it is the popover's own toggle. */
  readonly button: RefObject<HTMLButtonElement | null>;
  /** The `ⓘ` pressed: opens the field, or leaves the one shown. */
  press(): void;
  /** The field's edit: its Markdown, and the model it is written from. */
  change(text: string, doc: Doc): void;
  /** Leaves a shown field: it is saved, closed or kept up, as `commitOf` says. */
  commit(trigger: Trigger): void;
  /** Closes a shown field with what was typed thrown away. */
  discard(): void;
  /** Saves over `drawn`, the other note as the popover showed it: a newer one than that is shown first. */
  keepMine(drawn: string): void;
  composing(on: boolean): void;
  /** The popover was hidden, or its head went `inert` under Files, GitHub or a card over the window: the field waits. */
  hid(): void;
  /** Shows again a field that waits. */
  show(): void;
  /** Whether the field being shown was opened by the `ⓘ`, which alone gives it the keyboard; asked once. */
  takesFocus(): boolean;
}

let popovers = 0;

const shownAgain = (field: Edit): Edit => {
  const { waits: _, ...rest } = field;
  return { ...rest, shown: true };
};

/** The note of the thread `key`, as the head draws it, and the popover's state; it acknowledges the thread's refused notes. */
export function useThreadNote(
  store: ReadingStore,
  notes: NoteSources,
  channel: Hex,
  key: string,
): ThreadNoteState {
  const held = () => store.snapshot().reading.channels.get(channel)?.threads.get(key);
  const thread = useSyncExternalStore(store.subscribe, held);
  const channels = useSyncExternalStore(notes.link.subscribe, () => notes.link.get().channels);
  const [open, draw] = useState<NoteOpen>();
  // What the moves read: a trigger that comes before the next render sees the one before it, so that one leave sends once.
  const latest = useRef<NoteOpen>(undefined);
  // An input method's composition in the field, with the leave that waits for its end.
  const composition = useRef<{ waits?: Trigger } | undefined>(undefined);
  const focus = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  // A note is sent to the thread the head was mounted for, whatever it is told later.
  const [mounted] = useState(() => ({ channel, key }));
  const acknowledged = useRef(new Set<string>());
  const outbox = channels?.outboxes[channel];
  const undelivered = channels?.undelivered[channel];
  const view = thread && noteView(thread, outbox);

  const set = useCallback((next: NoteOpen | undefined) => {
    // A field that goes or hides takes its composition with it.
    if (!(next?.is === "edit" && next.shown)) composition.current = undefined;
    latest.current = next;
    draw(next);
  }, []);

  useEffect(() => {
    if (!thread) return;
    const next = open && noteMoved(open, { outbox, undelivered, note: thread.note });
    if (next !== open) {
      if (latest.current === open) set(next);
      return;
    }
    // A save whose call has not answered could be refused under a name not known yet: its refusal is the field's, so it waits.
    if (open?.is === "saving" && open.name === undefined) return;
    const names = refusedNotes(undelivered, key).filter((n) => !acknowledged.current.has(n));
    if (names.length === 0) return;
    for (const name of names) acknowledged.current.add(name);
    void notes.host.acknowledgeUndelivered({ channel, names }).catch(() => {});
  }, [open, thread, outbox, undelivered, notes, channel, key, set]);

  /** The thread the head was mounted for and its note, as they are when asked rather than when last drawn. */
  const now = () => {
    const at = store.snapshot().reading.channels.get(mounted.channel)?.threads.get(mounted.key);
    return (
      at && {
        thread: at,
        view: noteView(at, notes.link.get().channels?.outboxes[mounted.channel]),
      }
    );
  };

  const commit = (trigger: Trigger) => {
    const field = latest.current;
    if (field?.is !== "edit" || !field.shown) return;
    if (composition.current) {
      if (composition.current.waits !== "key") composition.current.waits = trigger;
      return;
    }
    const at = now();
    if (!at) return;
    const does = commitOf(field, at.view, trigger);
    if (does === "stay") return;
    if (does === "none") return set(undefined);
    if (does === "hide") return set({ ...field, shown: false });
    const text = sentText(field);
    const message = noteMessage(mounted.channel, mounted.key, text);
    if (!message) return;
    const since = at.thread.note?.position ?? -1;
    const { base } = field;
    const saving: NoteOpen = { is: "saving", base, text, since, listed: false, shown: false };
    set(saving);
    const ended = (sent: Sent | undefined) => {
      if (latest.current === saving) set(sendEnded(saving, sent));
    };
    void notes.host.send({ message }).then(ended, () => ended(undefined));
  };

  const leave = useRef(commit);
  useLayoutEffect(() => {
    leave.current = commit;
  });
  useEffect(
    () => () => {
      if (!composition.current) leave.current("leave");
    },
    [],
  );

  return {
    view,
    open,
    button,
    commit,
    press() {
      const field = latest.current;
      if (field?.is === "edit" && field.shown) return commit("leave");
      if (field?.is === "edit") {
        focus.current = true;
        return set(shownAgain(field));
      }
      const at = now();
      if (!at || at.view.locked) return;
      focus.current = true;
      set({ is: "edit", base: at.view.text, text: at.view.text, shown: true });
    },
    change(text, doc) {
      const field = latest.current;
      if (field?.is === "edit")
        set({ is: "edit", base: field.base, text, doc, shown: field.shown });
    },
    discard() {
      if (latest.current?.is === "edit" && latest.current.shown) set(undefined);
    },
    keepMine(drawn) {
      const field = latest.current;
      if (field?.is !== "edit") return;
      set({ ...field, base: drawn });
      // The press is a save of its own, so it also sends a text that failed.
      commit("key");
    },
    composing(on) {
      if (on) {
        composition.current = {};
        return;
      }
      const waits = composition.current?.waits;
      composition.current = undefined;
      if (waits) commit(waits);
    },
    hid() {
      const field = latest.current;
      if (field?.is === "edit" && field.shown) set({ ...field, shown: false, waits: true });
    },
    show() {
      const field = latest.current;
      if (field?.is === "edit" && !field.shown && field.waits) set(shownAgain(field));
    },
    takesFocus() {
      const takes = focus.current;
      focus.current = false;
      return takes;
    },
  };
}

/** The `ⓘ` over the popover `target`, which stands under it (`anchor`); it is marked while a note that did not go waits behind it. */
export function NoteButton({
  target,
  anchor,
  note,
}: {
  target: string;
  anchor: string;
  note: ThreadNoteState;
}) {
  const { open } = note;
  const failed = open?.is === "edit" && !open.shown && open.failed === true;
  const label = failed ? "Note, not saved" : "Note";
  return (
    <Button
      ref={note.button}
      kind="icon"
      aria-label={label}
      title={label}
      aria-expanded={open?.is === "edit" && open.shown}
      aria-controls={target}
      data-note-failed={failed || undefined}
      style={{ anchorName: anchor }}
      onClick={note.press}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="8" cy="4.9" r="1" />
        <path d="M8 7.3v4.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </Button>
  );
}

/** The id of a head's popover, and the anchor it stands under (the `ⓘ`): two heads can be on screen at once. */
export function usePopoverNames(): { id: string; anchor: string } {
  const [names] = useState(() => {
    const n = ++popovers;
    return { id: `pd-note-${n}`, anchor: `--pd-note-${n}` };
  });
  return names;
}

type Row = Pick<FieldView, "active" | "composing">;

/** The composer's field in `host` for as long as the editor is up, given `open`'s text when that is not what it last reported. */
function useNoteField(
  host: RefObject<HTMLDivElement | null>,
  field: RefObject<Field | null>,
  open: Edit,
  locked: boolean,
  note: ThreadNoteState,
) {
  const latest = useRef({ note, locked });
  useLayoutEffect(() => {
    latest.current = { note, locked };
  });
  const [view, setView] = useState<Row>({ active: [], composing: false });
  const look = useCallback(() => {
    const info = field.current?.state();
    if (!info) return;
    const { active, composing } = info;
    setView((was) =>
      was.composing === composing &&
      was.active.length === active.length &&
      was.active.every((one, at) => one === active[at])
        ? was
        : { active, composing },
    );
  }, [field]);
  // What the field last reported or was given: a render gives it nothing, so it never moves the caret.
  const held = useRef<string>(undefined);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const made = createField(element, {
      // Its keys are its own: Cmd+Enter is heard over the field, also while an input method composes.
      key: () => false,
      files: () => {},
      moved: look,
      composing: look,
      change(change) {
        const { text } = change.read();
        held.current = text;
        latest.current.note.change(text, made.doc());
        look();
      },
      label: () => undefined,
      picture: () => undefined,
      hint: () => ({ placeholder: "Why this thread exists, where you left off" }),
      editable: () => !latest.current.locked,
    });
    const box = element.querySelector(".pd-field");
    box?.classList.add("pd-note-field", "scroll");
    box?.setAttribute("aria-label", "Note text");
    field.current = made;
    held.current = undefined;
    return () => {
      field.current = null;
      made.destroy();
    };
  }, [host, field, look]);
  useLayoutEffect(() => {
    if (held.current === open.text) return;
    held.current = open.text;
    field.current?.setDraft({ text: open.text, markers: [] });
    look();
  }, [field, open.text, look]);
  // The field reads whether it takes edits only when it is refreshed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of `locked` is what the field is refreshed for
  useLayoutEffect(() => {
    field.current?.refresh();
  }, [field, locked]);
  const part = useMemo(
    () => ({
      tool(...step: Parameters<Field["tool"]>) {
        const done = field.current?.tool(...step) ?? false;
        look();
        return done;
      },
      focus: () => field.current?.focus(),
    }),
    [field, look],
  );
  return { part, view };
}

/** The field and the lines about it, for a note that reads as `current` now. */
function Editor({
  field,
  open,
  current,
  locked,
  note,
}: {
  field: RefObject<Field | null>;
  open: Edit;
  current: string;
  locked: boolean;
  note: ThreadNoteState;
}) {
  const host = useRef<HTMLDivElement>(null);
  const { part, view } = useNoteField(host, field, open, locked, note);
  const read = shown(open.base);
  const over = useMemo(() => tooLong(sentText(open)), [open]);
  // The buttons leave with the line they answer, so the keyboard goes back to the field first.
  const answered = (move: () => void) => () => {
    field.current?.focus();
    move();
  };
  return (
    <div className="pd-note">
      {current !== open.base && (
        <>
          {current === "" ? (
            <p className="pd-note-line">The note was removed while you were editing.</p>
          ) : (
            <>
              <p className="pd-note-line">Another note was saved while you were editing:</p>
              <p className="pd-note-text pd-note-other scroll">{shown(current)}</p>
            </>
          )}
          <div className="pd-note-actions">
            <Button onClick={answered(note.discard)}>Use theirs</Button>
            <Button kind="prominent" onClick={answered(() => note.keepMine(current))}>
              Keep mine
            </Button>
          </div>
        </>
      )}
      {/* A field draws bidi overrides and invisible code points as they are: the note is also read with them written out. */}
      {read !== open.base && <p className="pd-note-text scroll">{read}</p>}
      <div className="pd-note-editor">
        {/* Heard after the field's own listeners: a leave that waits for a composition reads the text the composition wrote. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears the events of the field made inside it */}
        <div
          ref={host}
          className="pd-note-host"
          onCompositionStart={() => note.composing(true)}
          onCompositionEnd={() => note.composing(false)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.metaKey) note.commit("key");
          }}
        />
        <FormattingRow part={part} view={view} off={locked ? "" : undefined} />
      </div>
      {locked ? (
        <p className="pd-note-line">A newer note cannot be read on this device.</p>
      ) : over ? (
        <p className="pd-note-line" data-failed="">
          A note holds at most {MAX_NOTE} characters.
        </p>
      ) : open.failed ? (
        <p className="pd-note-line" data-failed="">
          Not saved.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The note's popover under the `ⓘ` (`anchor`). It is up while the field is `shown`, which is not while the head is `inert`. It is a manual
 * popover, since the browser closes an auto one for any press outside before the field is saved: what leaves the field is heard here. It takes
 * the keyboard itself for a press on its own text. The Escape that follows is its own and not the panel's, as is one with the keyboard in no
 * field, where a note that came back after a failure has left it.
 */
export function NotePopover({
  id,
  anchor,
  note,
}: {
  id: string;
  anchor: string;
  note: ThreadNoteState;
}) {
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<Field>(null);
  const moves = useRef(note);
  useLayoutEffect(() => {
    moves.current = note;
  });
  const { open, view } = note;
  const up = open?.is === "edit" && open.shown;
  const waits = open?.is === "edit" && !open.shown && open.waits === true;
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const showing = element.matches(":popover-open");
    if (up && !showing) {
      element.showPopover();
      if (moves.current.takesFocus()) field.current?.focus();
    } else if (!up && showing) {
      // A menu or a link's address of the row goes with it, or it would still count as open with nothing drawn.
      for (const inner of element.querySelectorAll<HTMLElement>(":popover-open"))
        inner.hidePopover();
      element.hidePopover();
    }
  }, [up]);
  useLayoutEffect(() => {
    const element = box.current;
    if (!(up || waits) || !element) return;
    const look = () => {
      const inert = element.closest("[inert]") !== null;
      if (up && inert) moves.current.hid();
      else if (waits && !inert) moves.current.show();
    };
    look();
    // Files and GitHub make the thread's cell `inert`, and a card the whole window, and give it back with no render of the head. Only the
    // cell's popovers are hidden for it by the column.
    const observer = new MutationObserver(look);
    observer.observe(document.documentElement, { subtree: true, attributeFilter: ["inert"] });
    return () => observer.disconnect();
  }, [up, waits]);
  useEffect(() => {
    const element = box.current;
    if (!up || !element) return;
    const leaving = (event: Event) => {
      const at = event.target;
      if (!(at instanceof Node) || element.contains(at)) return;
      if (moves.current.button.current?.contains(at)) return;
      moves.current.commit("leave");
    };
    const away = () => moves.current.commit("leave");
    // In the capture phase on the document, before the frame's Escape, which would close the thread's panel. A menu or a link's address of
    // the formatting row takes the key first; the address's own field closes it itself.
    const keyed = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || !(event.target instanceof Node)) return;
      if (element.querySelector(".pd-link-pop")?.contains(event.target)) return;
      const inner = element.querySelector<HTMLElement>(
        ".pd-paragraph-menu:popover-open, .pd-link-pop:popover-open",
      );
      if (inner) {
        event.preventDefault();
        inner.hidePopover();
        return;
      }
      if (!element.contains(event.target)) return;
      event.preventDefault();
      moves.current.discard();
    };
    // Outside the popover, in the bubble phase: a card, a menu, a list and a dialog take their own Escape first, and so does a field. Before
    // the frame's on the window.
    const nowhere = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      const at = event.target;
      if (!(at instanceof Element) || at.closest("input, textarea, [contenteditable]")) return;
      if (document.querySelector("dialog[open]") !== null) return;
      if ([...document.querySelectorAll(":popover-open")].some((other) => other !== element))
        return;
      event.preventDefault();
      moves.current.discard();
    };
    document.addEventListener("pointerdown", leaving, true);
    document.addEventListener("focusin", leaving, true);
    document.addEventListener("keydown", keyed, true);
    document.addEventListener("keydown", nowhere);
    window.addEventListener("blur", away);
    return () => {
      document.removeEventListener("pointerdown", leaving, true);
      document.removeEventListener("focusin", leaving, true);
      document.removeEventListener("keydown", keyed, true);
      document.removeEventListener("keydown", nowhere);
      window.removeEventListener("blur", away);
    };
  }, [up]);
  return (
    <div
      ref={box}
      id={id}
      popover="manual"
      tabIndex={-1}
      className="pd-note-popover"
      style={{ positionAnchor: anchor }}
      onToggle={(event) => {
        if (event.newState === "closed" && !event.currentTarget.matches(":popover-open"))
          note.hid();
      }}
    >
      {open?.is === "edit" && (
        <Editor
          field={field}
          open={open}
          current={view?.text ?? ""}
          locked={view?.locked === true}
          note={note}
        />
      )}
    </div>
  );
}
