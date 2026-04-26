/**
 * In-memory ledger of payment signatures that have already been redeemed for
 * a code review. Keeps `submit-code-review` from accepting the same on-chain
 * payment twice within a single server lifetime.
 *
 * This is intentionally process-local — it resets on restart, which is fine
 * for the template (and for deployments behind a single Railway/Fly worker).
 * If you horizontally scale, swap this for Redis or a DB-backed nonce table.
 */
const consumedSignatures = new Set<string>();

/** Returns true if this signature has already been redeemed. */
export function isPaymentConsumed(signature: string): boolean {
  return consumedSignatures.has(signature);
}

/** Marks a signature as redeemed. Idempotent. */
export function markPaymentConsumed(signature: string): void {
  consumedSignatures.add(signature);
}

/** Test-only helper. Not exported through the package barrel. */
export function _resetConsumedPaymentsForTests(): void {
  consumedSignatures.clear();
}
