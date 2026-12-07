/**
 * A P-256 public key written in the forms of SEC 1, 2.3.3, for the tests that must see a reader
 * refuse all but the uncompressed one. The hybrid form (`0x06` or `0x07`, by the parity of y, then
 * x and y) is built by hand: Node's `ECDH.convertKey` builds it on OpenSSL and throws on BoringSSL
 * (Electron's Node), and the hand-built bytes are what the tests need on both.
 */
import { ECDH } from "node:crypto";

export type PointForm = "compressed" | "hybrid";

/** The 65-byte uncompressed `point` (`0x04`, x, y) in `form`. */
export function pointInForm(form: PointForm, point: Uint8Array): Buffer {
  if (form === "compressed") {
    return Buffer.from(
      ECDH.convertKey(
        Buffer.from(point),
        "prime256v1",
        undefined,
        undefined,
        "compressed",
      ) as Buffer,
    );
  }
  return Buffer.concat([Buffer.from([0x06 | ((point[64] ?? 0) & 1)]), point.subarray(1)]);
}
