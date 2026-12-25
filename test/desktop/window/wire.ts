/**
 * How the page driver's two halves talk: one line of JSON for each message, with the two values
 * JSON loses made explicit (bytes and `undefined`). V8's own serializer would do, but the test's
 * Node and Electron's differ in its version, and a line the other end cannot read stops the run.
 */

/** What starts a line of a reply on the app's stdout, which also carries what the app prints. */
export const REPLY = "@@driver ";

/** A message as one line of text. */
export const encode = (message: unknown): string =>
  JSON.stringify(message, (_key, value: unknown) =>
    value instanceof Uint8Array
      ? { $bytes: Buffer.from(value).toString("base64") }
      : value === undefined
        ? { $undefined: true }
        : value,
  );

/** The message a line of `encode` holds, with bytes as `Uint8Array` and `undefined` where it was. */
export function decode(line: string): unknown {
  const revive = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null) return value;
    if ("$bytes" in value) return new Uint8Array(Buffer.from(value.$bytes as string, "base64"));
    if ("$undefined" in value) return undefined;
    if (Array.isArray(value)) return value.map(revive);
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, revive(inner)]));
  };
  return revive(JSON.parse(line));
}
