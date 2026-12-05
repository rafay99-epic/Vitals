/**
 * What a pairing error means for the screens. The session only hands over text, so this reads the
 * gateway's "Pairing code <reason>" replies and the Wi-Fi pairing's timeout and refusal lines.
 * Anything else stays a plain message shown where the user is.
 */
export type PairFailure =
  | { readonly kind: "none" }
  | { readonly kind: "unanswered" }
  | { readonly kind: "code"; readonly reason: "expired" | "used" | "invalid" }
  | { readonly kind: "other"; readonly message: string };

const CODE = /^Pairing code (expired|used|invalid)$/;

const UNANSWERED = [/did not answer in time/i, /the mac said no/i];

export const failureOf = (error: string | null): PairFailure => {
  if (error === null) return { kind: "none" };
  const reason = CODE.exec(error.trim())?.[1];
  if (reason === "expired" || reason === "used" || reason === "invalid") return { kind: "code", reason };
  if (UNANSWERED.some((pattern) => pattern.test(error))) return { kind: "unanswered" };
  return { kind: "other", message: error };
};
