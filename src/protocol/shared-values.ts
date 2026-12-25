/** One array for each value that repeats: the ids a sequence says at every message, which cost about 250 bytes each as arrays of their own. */

import { idKey } from "./device-log.ts";
import { refKey } from "./device-reader.ts";
import type { MessageHeader, Reference } from "./messages.ts";
import type { Bytes } from "./platform.ts";

/** Gives back the first copy it saw of a value. The arrays are shared, so nobody writes into one. */
export class SharedValues {
  #ids = new Map<string, Bytes>();
  #references = new Map<string, Reference>();

  id(value: Bytes): Bytes {
    const key = idKey(value);
    const held = this.#ids.get(key);
    if (held) return held;
    this.#ids.set(key, value);
    return value;
  }

  reference(value: Reference): Reference {
    const key = refKey(value);
    const held = this.#references.get(key);
    if (held) return held;
    const reference = { device: this.id(value.device), name: value.name };
    this.#references.set(key, reference);
    return reference;
  }

  /** The same header, with the values a sequence repeats shared: only its name and its files are its own. */
  header(h: MessageHeader): MessageHeader {
    return {
      ...h,
      channel: this.id(h.channel),
      epoch: this.id(h.epoch),
      sender: this.id(h.sender),
      run: this.id(h.run),
      incarnation: this.id(h.incarnation),
      to: h.to && this.id(h.to),
      re: h.re && this.reference(h.re),
      thread: h.thread && this.reference(h.thread),
    };
  }
}
