/**
 * The thread's note in the head (thread fields design 7): the `ⓘ` that shows it, and one popover that shows the note with `Edit` or its field with
 * `Save` and `Cancel`. A Save goes through `channels:send` and the app's outbox; the popover stays until the relay places the note or refuses it,
 * and a refused note of the thread is acknowledged. The note is the owner's text: it reaches the page as React children, its hidden code points
 * written as numbers.
 */
import {
  type FormEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type ChannelsState, type HostApi, MAX_NOTE, type Sent } from "../../host-interface.ts";
import { Button } from "../shared/components/button.tsx";
import { shown } from "../shared/markdown/marks.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import {
  type NoteOpen,
  type NoteView,
  noteMessage,
  noteMoved,
  noteView,
  refusedNotes,
  sendEnded,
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

/** The note of the head's thread, the popover's state, and a Save. */
export interface ThreadNoteState {
  readonly view: NoteView | undefined;
  readonly open: NoteOpen | undefined;
  setOpen(open: NoteOpen | undefined): void;
  /** Whether the field holds what a click outside must not discard: a text that differs from the one it opened with, or a Save on its way. */
  readonly kept: boolean;
  /** Opens the field on the note `text`; a field that is kept stays as it is. */
  edit(text: string): void;
  /** Saves `text` over `drawn`, the note the popover showed when Save was pressed: nothing when another one came since, or the note locked. */
  save(drawn: string, text: string): void;
}

let popovers = 0;

const kept = (open: NoteOpen | undefined) =>
  open?.is === "saving" || (open?.is === "edit" && open.text !== open.base);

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
  const [open, setOpen] = useState<NoteOpen>();
  const acknowledged = useRef(new Set<string>());
  const outbox = channels?.outboxes[channel];
  const undelivered = channels?.undelivered[channel];
  const view = thread && noteView(thread, outbox);

  useEffect(() => {
    if (!thread) return;
    const now = noteView(thread, outbox);
    // The note went, or no longer reads here: there is nothing to show.
    if (open?.is === "view" && (now.text === "" || now.locked)) {
      setOpen(undefined);
      return;
    }
    const next = open && noteMoved(open, { outbox, undelivered, note: thread.note });
    if (next !== open) {
      setOpen(next);
      return;
    }
    // A Save whose call has not answered could be refused under a name not known yet: its refusal is the field's, so it waits.
    if (open?.is === "saving" && open.name === undefined) return;
    const names = refusedNotes(undelivered, key).filter((n) => !acknowledged.current.has(n));
    if (names.length === 0) return;
    for (const name of names) acknowledged.current.add(name);
    void notes.host.acknowledgeUndelivered({ channel, names }).catch(() => {});
  }, [open, thread, outbox, undelivered, notes, channel, key]);

  const save = (drawn: string, text: string) => {
    const now = held();
    if (!now || open?.is !== "edit") return;
    const current = noteView(now, notes.link.get().channels?.outboxes[channel]);
    // Another note came after the popover was drawn: it is drawn first, and only a press that saw it saves over it.
    if (current.locked || current.text !== drawn) return;
    const message = noteMessage(channel, key, text);
    if (!message) return;
    const since = now.note?.position ?? -1;
    const saving: NoteOpen = { is: "saving", base: open.base, text, since, listed: false };
    setOpen(saving);
    const ended = (sent: Sent | undefined) =>
      setOpen((o) => (o === saving ? sendEnded(saving, sent) : o));
    void notes.host.send({ message }).then(ended, () => ended(undefined));
  };

  const edit = (text: string) => setOpen((o) => (kept(o) ? o : { is: "edit", base: text, text }));

  return { view, open, setOpen, kept: kept(open), edit, save };
}

/** The `ⓘ`: it opens and closes the popover `target` on the note, and leaves it open while its field is `kept`. */
export function NoteButton({
  target,
  pressed,
  kept,
}: {
  target: string;
  pressed: boolean;
  kept: boolean;
}) {
  return (
    <Button
      kind="icon"
      aria-label="Note"
      title="Note"
      aria-expanded={pressed}
      popoverTarget={target}
      onClick={(event) => kept && event.preventDefault()}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="8" cy="4.9" r="1" />
        <path d="M8 7.3v4.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </Button>
  );
}

/** The id of a head's popover, and the anchor it stands under (the `…`): two heads can be on screen at once. */
export function usePopoverNames(): { id: string; anchor: string } {
  const [names] = useState(() => {
    const n = ++popovers;
    return { id: `pd-note-${n}`, anchor: `--pd-note-${n}` };
  });
  return names;
}

const codePointCount = (text: string) => [...text].length;

/** The field, the lines about it and Save, for a note shown as `current` now. */
function Editor({
  open,
  current,
  locked,
  onChange,
  onSave,
  onCancel,
}: {
  open: Extract<NoteOpen, { is: "edit" | "saving" }>;
  current: string;
  locked: boolean;
  onChange(text: string): void;
  onSave(drawn: string, text: string): void;
  onCancel(): void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);
  const saving = open.is === "saving";
  const failed = open.is === "edit" && open.failed === true;
  // A send that did not go gives the field back the keyboard, which Save had.
  useEffect(() => {
    if (failed) field.current?.focus();
  }, [failed]);
  const long = codePointCount(open.text) > MAX_NOTE;
  // A Save on its way is itself the note shown, from the outbox: it is not another one, nor a removal by another.
  const changed = !saving && current !== open.base;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!saving && !long && !locked && open.text !== current) onSave(current, open.text);
  };
  return (
    <form className="pd-note" onSubmit={submit}>
      {changed &&
        (current === "" ? (
          <p className="pd-note-line">The note was removed while you were editing.</p>
        ) : (
          <>
            <p className="pd-note-line">Another note was saved while you were editing:</p>
            <p className="pd-note-text pd-note-other scroll">{shown(current)}</p>
          </>
        ))}
      <textarea
        ref={field}
        className="pd-note-field"
        aria-label="Note text"
        placeholder="Why this thread exists, where you left off"
        rows={3}
        value={open.text}
        readOnly={saving}
        onChange={(event) => onChange(event.target.value)}
      />
      {locked ? (
        <p className="pd-note-line">A newer note cannot be read on this device.</p>
      ) : long ? (
        <p className="pd-note-line" data-failed="">
          A note holds at most {MAX_NOTE} characters.
        </p>
      ) : failed ? (
        <p className="pd-note-line" data-failed="">
          Not saved.
        </p>
      ) : null}
      <div className="pd-note-actions">
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          type="submit"
          kind="prominent"
          disabled={saving || long || locked || open.text === current}
        >
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}

/**
 * The note's popover under the `…` (`anchor`): the note and `Edit`, or the editor. The page keeps it closed while `open` is none; the `ⓘ` opens
 * and closes it by itself, which `onToggle` tells. Its Escape closes it before the frame's, which would close the thread's panel. With the field
 * it is a manual popover, since the browser closes an auto one for any press outside, which would discard what is typed: a press outside closes
 * it here while the field is not kept. The mode does not wait for the first change of the text, since a switch hides an open popover and would
 * take the keyboard from the field mid-word.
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
  const { open, setOpen, view } = note;
  const editing = open?.is === "edit" || open?.is === "saving";
  const dismissable = editing && !note.kept;
  // It also shows the popover again after Edit, whose switch to manual hid it.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const showing = element.matches(":popover-open");
    if (open && !showing) element.showPopover();
    else if (!open && showing) element.hidePopover();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    // In the capture phase on the document: a press on the note's text leaves the focus on the body.
    const keyed = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      setOpen(undefined);
    };
    document.addEventListener("keydown", keyed, true);
    return () => document.removeEventListener("keydown", keyed, true);
  }, [open, setOpen]);
  useEffect(() => {
    if (!dismissable) return;
    const pressed = (event: PointerEvent) => {
      const at = event.target;
      // The ⓘ closes it by itself.
      if (!(at instanceof Element) || at.closest(`[popovertarget="${id}"]`)) return;
      if (!box.current?.contains(at)) setOpen(undefined);
    };
    document.addEventListener("pointerdown", pressed, true);
    return () => document.removeEventListener("pointerdown", pressed, true);
  }, [dismissable, id, setOpen]);
  const current = view?.text ?? "";
  return (
    <div
      ref={box}
      id={id}
      popover={editing ? "manual" : "auto"}
      className="pd-note-popover"
      style={{ positionAnchor: anchor }}
      onToggle={(event) => {
        if (event.newState === "closed") setOpen(undefined);
        else if (!open) setOpen({ is: "view" });
      }}
    >
      {open?.is === "view" && current !== "" ? (
        <div className="pd-note">
          <p className="pd-note-text scroll">{shown(current)}</p>
          <div className="pd-note-actions">
            <Button onClick={() => setOpen({ is: "edit", base: current, text: current })}>
              Edit
            </Button>
          </div>
        </div>
      ) : open?.is === "edit" || open?.is === "saving" ? (
        <Editor
          open={open}
          current={current}
          locked={view?.locked === true}
          onChange={(text) => open.is === "edit" && setOpen({ is: "edit", base: open.base, text })}
          onSave={note.save}
          onCancel={() => setOpen(undefined)}
        />
      ) : null}
    </div>
  );
}
