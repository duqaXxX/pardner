const DIRECTIVES = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "object-src 'none'",
];
const TRUSTED_TYPES = ["require-trusted-types-for 'script'", "trusted-types 'none'"];

/**
 * The content policy (design 4.1, layers 2 and 3). `full` is the one the app sends; the other two
 * leave a layer out so that a test can measure the layers behind it.
 */
export type PolicyName = "full" | "no-trusted-types" | "none";

/** The `content-security-policy` header value, or undefined when no layer is on. */
export function contentPolicy(name: PolicyName): string | undefined {
  if (name === "none") return undefined;
  return [...DIRECTIVES, ...(name === "full" ? TRUSTED_TYPES : [])].join("; ");
}
