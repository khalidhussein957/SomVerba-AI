/**
 * Shared error code prefixes used across mutations to signal
 * fallback-eligible failures to the client.
 *
 * These are prepended to human copy so a client can `.includes(...)`
 * on the stable code and act (e.g. fall back to a pending-invite
 * flow) without brittle matching on the human text. Kept in one
 * place so a rename can't silently break the fallback callers.
 */
export const ERR_NO_ACCOUNT = "ERR_NO_ACCOUNT";

/** Standardized `no account with that email` message body. */
export function noAccountError(): Error {
  return new Error(
    `${ERR_NO_ACCOUNT}: No account with that email. They need to sign up first.`,
  );
}
