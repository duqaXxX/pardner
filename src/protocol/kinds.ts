/**
 * The kinds of a message (6.4's table) and of an item of the relay's sequence, by name, as their
 * bytes on the wire. It imports nothing, so a module that reads a kind loads nothing with it.
 */

/** A text of a person or of a bot. */
export const KIND_TEXT = 1;
/** A prompt: an app's, to a bot. */
export const KIND_PROMPT = 2;
/** Whether a message with this header is a prompt that begins a thread. */
export const beginsThread = (h: { kind: number; thread?: unknown }): boolean =>
  h.kind === KIND_PROMPT && !h.thread;
/** The session's bot of the thread `root` opens: the one its opening prompt mentions, from which alone the thread takes a title. */
export const threadBot = <Id>(root: { kind: number; to?: Id | undefined }): Id | undefined =>
  root.kind === KIND_PROMPT ? root.to : undefined;
/** The kind of a bot's start (6.4): a start belongs to the run that wrote it. */
export const KIND_START = 3;
/** A part of an answer that is not whole yet. */
export const KIND_PART = 4;
/** The whole answer to a prompt. */
export const KIND_ANSWER = 5;
/** A prompt's run was stopped before its answer. */
export const KIND_CUT = 6;
/** A prompt the bot did not read, or did not run. */
export const KIND_UNREAD = 7;
/** The kind of a channel's state (6.4, paged-history design 4.8): a bot's, into a conversation channel it is bound in. */
export const KIND_STATE = 8;
/** A bot's request to a person: an approval or a question. */
export const KIND_REQUEST = 9;
/** A person's reply to a request. */
export const KIND_REPLY = 10;
/** An edit of an earlier message, by its writer. */
export const KIND_EDIT = 11;
/** The kind of a build of the app (6.4): the relay keeps the newest of a bot's builds (SD 5.12, point 8). */
export const KIND_BUILD = 12;
/** The kind of a bot's profile (6.4, 6.8): it names its sender alone, so it has no `to` and no `re`. */
export const KIND_PROFILE = 13;
/** The kind of a channel's name (6.4, 6.8): sent by an app into its own conversation channel. */
export const KIND_CHANNEL_NAME = 14;
/** The kind of a person's name: sent by an app into the person's space. */
export const KIND_PERSON_NAME = 15;
/** The kind of a device's name: sent by that app into the person's space. */
export const KIND_DEVICE_NAME = 16;
/** The kind of an arrangement of the sidebar's sections: sent by an app into the person's space (sidebar sections design 2). */
export const KIND_ARRANGEMENT = 17;
/** The kind of a bot's usage (6.4, paged-history design 4.8): it names its sender alone, in the person's space, so it has no `to` and no `re`. */
export const KIND_USAGE = 18;

/** Whether `kind` is a name's: a channel's, a person's or a device's. */
export const isNameKind = (kind: number): boolean =>
  kind >= KIND_CHANNEL_NAME && kind <= KIND_DEVICE_NAME;
/** The kinds whose messages stand by a base (sidebar sections design 3.2, person profile design 3.2): the walk, the gate, the drop and the verdicts are one mechanism for both. */
export type WalkKind = typeof KIND_ARRANGEMENT | typeof KIND_PERSON_NAME;
/** Whether `kind` is one of `WalkKind`: such a message takes a body from the copy at its first place alone. */
export const isWalkKind = (kind: number): kind is WalkKind =>
  kind === KIND_ARRANGEMENT || kind === KIND_PERSON_NAME;

/** The kinds of an item: the ones a `submit` frame carries, and the tombstone, which only a journal, an `item` and a `got` hold. */
export const ITEM = {
  device: 1,
  member: 2,
  epoch: 3,
  message: 4,
  tombstone: 5,
  deletion: 6,
} as const;

/** The item kinds a `submit` frame carries: all but the tombstone, which the relay alone writes. */
export type SubmitKind = Exclude<(typeof ITEM)[keyof typeof ITEM], typeof ITEM.tombstone>;
