/**
 * One send at a time (plan 5.3): the draft is marked sending before the page calls `composer:send`, and a second press, a held Return
 * (`event.repeat`) and the second click of a double click send nothing. The mark ends when the call has answered, with the entry made
 * and the draft emptied, not when the message is delivered: the next text sent meanwhile is a send of its own, as Swift's.
 */
export interface Gate {
  readonly sending: boolean;
}

export const IDLE: Gate = { sending: false };

/** Whether this press sends, and the gate after it: a repeat of a held key never does, and a gate marked sending refuses. */
export function press(gate: Gate, key: { repeat?: boolean } = {}): { go: boolean; gate: Gate } {
  if (key.repeat || gate.sending) return { go: false, gate };
  return { go: true, gate: { sending: true } };
}

/** The gate once the call has answered. */
export const released = (): Gate => IDLE;
