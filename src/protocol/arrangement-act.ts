/**
 * The five acts of the sidebar's sections (sidebar sections design 3), the one that names the Panels channel (files panel design 4), the one that
 * sets `askBeside` (#682) and the one that sets the notification toggles (push design 6): the arrangement an act makes of the one a device shows,
 * built whole. The encoding and the limits are the writer's.
 */
import { isRecord } from "./bytes.ts";
import { NOTIFY_TOGGLES, type NotifyToggles, notifyToggles } from "./notify-toggles.ts";
import type { Arrangement } from "./profile.ts";
import { carriedFits, isChannelId, MAX_CHANNELS, MAX_SECTIONS, nameFits } from "./profile-rules.ts";

/** An act of the person on the sections; ids are lowercase hex, `null` is "last", "no section" or "top level" as the designs' tables say. */
export type ArrangeAct =
  | { type: "section-new"; name: string; channel?: string; parent?: string | null }
  | { type: "section-rename"; section: string; name: string }
  | { type: "section-move"; section: string; before: string | null; parent: string | null }
  | { type: "section-remove"; section: string }
  | { type: "channel-move"; channel: string; section: string | null; before: string | null }
  | { type: "panels"; channel: string }
  | { type: "ask-beside"; ask: boolean }
  // `onlyAbsent` is the write an app makes by itself: it fills the toggles the arrangement holds no value of, and leaves the others.
  | ({ type: "notify"; onlyAbsent?: boolean } & NotifyToggles);

const isId = (x: unknown): x is string => typeof x === "string";
const orNull = (x: unknown): x is string | null => x === null || isId(x);

/**
 * The arrangement `act` makes of `shown`, `bad-input` when its form or name is refused, a move's `before` is the moved item
 * itself, or it names a section or channel `shown` or the sequence (`held`: its conversation channels) does not hold, and
 * `too-many` when the result passes a limit, `nothing` when an act for the absent alone finds none. Channels the sequence does not hold are dropped before the limits (design 3, round 1's finding 2).
 * Nested sections design 3: a `parent` names a section `shown` holds, a move needs one and refuses the moved section or a descendant
 * of it, its `before` is a child of that parent, and the carried bound counts `parent`.
 */
export function applyAct(
  shown: Arrangement,
  act: unknown,
  held: ReadonlySet<string>,
  newId: () => string,
): Arrangement | "bad-input" | "too-many" | "nothing" {
  const a = (typeof act === "object" && act !== null ? act : {}) as Record<string, unknown>;
  const { section, channel, before, name, parent } = a;
  const forms: Record<string, boolean> = {
    "section-new": (channel == null || isId(channel)) && (parent == null || isId(parent)), // an absent one may arrive as null
    "section-rename": isId(section),
    "section-move": isId(section) && orNull(before) && orNull(parent), // `parent` is required: absent is no top level
    "section-remove": isId(section),
    "channel-move": isId(channel) && orNull(section) && orNull(before),
    panels: isChannelId(channel),
    "ask-beside": typeof a.ask === "boolean",
    // At least one toggle, and each one named is a boolean.
    notify:
      Object.keys(notifyToggles(a)).length > 0 &&
      [...NOTIFY_TOGGLES.map((t) => a[t]), a.onlyAbsent].every(
        (v) => v === undefined || typeof v === "boolean",
      ),
  };
  const named = a.type === "section-new" || a.type === "section-rename";
  if (
    typeof a.type !== "string" ||
    !Object.hasOwn(forms, a.type) ||
    !forms[a.type] ||
    (named && !nameFits("device", name)) ||
    (before != null && before === (a.type === "channel-move" ? channel : section))
  )
    return "bad-input";
  // The Panels channel, `askBeside` and `notify` are carried beside the sections: fields the relay never reads, so the channel is none the sequence must hold. Each counts in the carried bound like any carried field.
  if (a.type === "panels" || a.type === "ask-beside" || a.type === "notify") {
    // A toggle the act does not name stays, and so does what a later version wrote inside `notify`.
    const { notify } = shown;
    const given = notifyToggles(a);
    const chosen = a.onlyAbsent === true ? notifyToggles(notify) : {};
    if (a.type === "notify" && Object.keys(given).every((toggle) => toggle in chosen))
      return "nothing";
    const field =
      a.type === "panels"
        ? { panels: channel }
        : a.type === "ask-beside"
          ? { askBeside: a.ask }
          : { notify: { ...(isRecord(notify) && notify), ...given, ...chosen } };
    const made = { ...shown, ...field } as Arrangement;
    return carriedFits(made) ? made : "too-many";
  }
  const sections = shown.sections.map((s) => ({
    ...s,
    channels: [...s.channels],
    parent: s.parent ?? null,
  }));
  const at = (id: unknown) => sections.findIndex((s) => s.id === id);
  const leave = (c: unknown) => {
    for (const s of sections) s.channels = s.channels.filter((x) => x !== c);
  };
  const into = sections[at(section)];
  if (a.type === "section-new") {
    if (channel != null && !held.has(channel as string)) return "bad-input";
    if (parent != null && at(parent) < 0) return "bad-input";
    leave(channel);
    sections.push({
      id: newId(),
      name: name as string,
      channels: channel == null ? [] : [channel as string],
      parent: (parent as string | null | undefined) ?? null,
    });
  } else if (a.type === "section-rename") {
    if (!into) return "bad-input";
    into.name = name as string;
  } else if (a.type === "section-move") {
    if (!into || (before !== null && at(before) < 0)) return "bad-input";
    const under = sections[at(parent)];
    if (parent !== null && !under) return "bad-input";
    if (before !== null && sections[at(before)]?.parent !== parent) return "bad-input";
    // The moved section's own chain of parents may not pass through it: a section would sit in itself.
    for (let up = under, steps = 0; up && steps <= sections.length; steps++) {
      if (up === into) return "bad-input";
      up = sections[at(up.parent)];
    }
    sections.splice(at(section), 1);
    into.parent = parent as string | null;
    sections.splice(before === null ? sections.length : at(before), 0, into);
  } else if (a.type === "section-remove") {
    if (!into) return "bad-input";
    // The direct subsections take its place, in array order, and its parent.
    const kids = sections.filter((s) => s.parent === into.id);
    for (const k of kids) k.parent = into.parent;
    const rest = sections.filter((s) => !kids.includes(s));
    rest.splice(rest.indexOf(into), 1, ...kids);
    sections.splice(0, sections.length, ...rest);
  } else {
    if (!held.has(channel as string) || (section !== null && !into)) return "bad-input";
    if (before !== null && !into?.channels.includes(before as string)) return "bad-input";
    leave(channel);
    if (into)
      into.channels.splice(
        before === null ? into.channels.length : into.channels.indexOf(before as string),
        0,
        channel as string,
      );
  }
  for (const s of sections) s.channels = s.channels.filter((c) => held.has(c));
  // A top-level section holds no `parent`: one written as `null` would count in the carried bound and read as none.
  const made: Arrangement = {
    ...shown,
    sections: sections.map(({ parent, ...s }) => (parent === null ? s : { ...s, parent })),
  };
  if (
    sections.length > MAX_SECTIONS ||
    sections.reduce((n, s) => n + s.channels.length, 0) > MAX_CHANNELS ||
    !carriedFits(made)
  )
    return "too-many";
  return made;
}
