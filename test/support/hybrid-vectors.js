/**
 * The cases of `test/protocol/vectors/hybrid.json`, the primitives under the protocol and the parts of the hybrid seal,
 * which `Platform` does not reach: one runner for Node, the desktop app's primitives and the iPhone, whose
 * `CompositionTests` runs this text in its context. A script whose value is the function, so that it loads in any of
 * them: it gives the names of the cases that failed. `hpke` is `createHpke` over `crypto`.
 */
(function failedHybrid(hpke, crypto, file) {
  const bytes = (hex = "") => Uint8Array.from(hex.match(/../g) ?? [], (b) => Number.parseInt(b, 16));
  const hex = (data) => Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
  const run = (c) => {
    const [s, sk, data, input, info, aad, recipient] = [
      c.s,
      c.sk,
      c.bytes,
      c.input,
      c.info,
      c.aad,
      c.public,
    ].map(bytes);
    switch (c.op) {
      case "sha3-256":
        return hex(crypto.sha3_256(input));
      case "mlkem-public":
        return hex(crypto.mlkemPublic(s));
      case "mlkem-decapsulate":
        return hex(crypto.mlkemDecapsulate(s, data));
      case "mlkem-roundtrip": {
        const made = crypto.mlkemEncapsulate(crypto.mlkemPublic(s));
        const got = crypto.mlkemDecapsulate(s, made.ciphertext);
        return hex(got) === hex(made.shared) ? "agreed" : "failed";
      }
      case "mlkem-encapsulate-refuses":
        crypto.mlkemEncapsulate(recipient);
        return "taken";
      case "hybrid-public":
        return hex(hpke.hybridKeyPairOf(s, sk).pk);
      case "hybrid-secret":
        return hex(
          hpke.hybridSecretWith(
            hpke.hybridKeyPairOf(s, sk).pk,
            (point) => crypto.p256Agree(sk, point),
            (ciphertext) => crypto.mlkemDecapsulate(s, ciphertext),
            data,
          ),
        );
      case "hybrid-open":
        return hex(hpke.hybridOpen(hpke.hybridKeyPairOf(s, sk), data, info, aad, input));
      case "hybrid-roundtrip": {
        const pair = hpke.deriveHybridKeyPair(s);
        const { enc, sealed } = hpke.hybridSeal(pair.pk, info, aad, input);
        if (hex(hpke.hybridOpen(pair, enc, info, aad, sealed)) !== c.input) return "failed";
        try {
          hpke.hybridOpen(pair, enc, bytes("00"), aad, sealed);
        } catch {
          return "opened";
        }
        return "opened under another info";
      }
      case "hybrid-seal-refuses":
        hpke.hybridSeal(recipient, info, aad, input);
        return "taken";
      default:
        return `unknown op ${c.op}`;
    }
  };
  return file.cases
    .filter((c) => {
      let got;
      try {
        got = run(c);
      } catch {
        got = "throws"; // which a case may expect
      }
      return got !== (c.fails === undefined ? (c.output ?? "") : c.fails);
    })
    .map((c) => c.name);
});
