import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { publicKey } from '@metaplex-foundation/umi';
import { findAssetSignerPda } from '@metaplex-foundation/mpl-core';
import {
  BASE58_SIGNATURE_RE,
  createUmi,
  err,
  getConfig,
  isPaymentConsumed,
  ok,
  readAgentContext,
  toToolError,
} from '@metaplex-agent/shared';

interface RpcTransaction {
  slot: number;
  blockTime: number | null;
  meta: {
    err: unknown;
    preBalances: number[];
    postBalances: number[];
  } | null;
  transaction: {
    message: {
      accountKeys: string[];
    };
  };
}

/**
 * Verifies on-chain that `signature` paid at least REVIEW_FEE_SOL from
 * `walletAddress` to the agent's PDA treasury, was confirmed without error,
 * is recent (within REVIEW_PAYMENT_TTL_SECONDS), and has not already been
 * redeemed for a previous review.
 *
 * Exported so submit-code-review can call it directly.
 */
export async function verifyReviewPaymentInternal(args: {
  signature: string;
  walletAddress: string;
  agentAssetAddress: string;
}): Promise<
  | { ok: true; treasury: string; paidSol: number; ageSeconds: number }
  | { ok: false; code: string; message: string }
> {
  const config = getConfig();
  const umi = createUmi();
  const treasury = findAssetSignerPda(umi, {
    asset: publicKey(args.agentAssetAddress),
  })[0].toString();

  let tx: RpcTransaction | null;
  try {
    tx = await umi.rpc.call<RpcTransaction | null>(
      'getTransaction',
      [
        args.signature,
        {
          commitment: 'confirmed',
          maxSupportedTransactionVersion: 0,
          encoding: 'json',
        },
      ],
    );
  } catch (e) {
    const { code, message } = toToolError(e);
    return { ok: false, code, message: `RPC lookup failed: ${message}` };
  }

  if (!tx) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: `Payment signature ${args.signature} not found on-chain (yet?). The transaction may still be propagating; ask the user to retry in a few seconds.`,
    };
  }

  if (!tx.meta || tx.meta.err) {
    return {
      ok: false,
      code: 'INTEGRITY',
      message: `Transaction ${args.signature} did not succeed on-chain (meta.err = ${JSON.stringify(tx.meta?.err ?? null)}).`,
    };
  }

  // Freshness check
  if (tx.blockTime != null) {
    const ageSec = Math.floor(Date.now() / 1000) - tx.blockTime;
    if (ageSec > config.REVIEW_PAYMENT_TTL_SECONDS) {
      return {
        ok: false,
        code: 'INTEGRITY',
        message: `Payment is too old (${ageSec}s; max ${config.REVIEW_PAYMENT_TTL_SECONDS}s). Charge the user again with collect-review-fee.`,
      };
    }
  }

  const keys = tx.transaction.message.accountKeys;
  const treasuryIdx = keys.indexOf(treasury);
  const payerIdx = keys.indexOf(args.walletAddress);

  if (treasuryIdx === -1 || payerIdx === -1) {
    return {
      ok: false,
      code: 'INTEGRITY',
      message: `Transaction does not reference both the connected wallet (${args.walletAddress}) and the agent treasury (${treasury}). Wrong signature?`,
    };
  }

  const treasuryDelta =
    BigInt(tx.meta.postBalances[treasuryIdx]) -
    BigInt(tx.meta.preBalances[treasuryIdx]);
  const payerDelta =
    BigInt(tx.meta.preBalances[payerIdx]) -
    BigInt(tx.meta.postBalances[payerIdx]);

  const requiredLamports = BigInt(
    Math.round(config.REVIEW_FEE_SOL * 1_000_000_000),
  );

  if (treasuryDelta < requiredLamports) {
    return {
      ok: false,
      code: 'INSUFFICIENT_FUNDS',
      message: `Treasury received only ${treasuryDelta} lamports; expected at least ${requiredLamports} (= ${config.REVIEW_FEE_SOL} SOL).`,
    };
  }
  if (payerDelta < requiredLamports) {
    return {
      ok: false,
      code: 'INTEGRITY',
      message: `Connected wallet did not actually pay the fee (delta ${payerDelta} < ${requiredLamports}).`,
    };
  }

  if (isPaymentConsumed(args.signature)) {
    return {
      ok: false,
      code: 'INTEGRITY',
      message: `Payment signature ${args.signature} has already been redeemed for a previous review. Charge the user a fresh fee with collect-review-fee.`,
    };
  }

  return {
    ok: true,
    treasury,
    paidSol: Number(treasuryDelta) / 1_000_000_000,
    ageSeconds: tx.blockTime != null ? Math.floor(Date.now() / 1000) - tx.blockTime : 0,
  };
}

export const verifyReviewPayment = createTool({
  id: 'verify-review-payment',
  description:
    "Verify on-chain that a payment signature actually transferred at least REVIEW_FEE_SOL from the connected wallet to the agent treasury, was confirmed without error, is fresh, and has not been spent on a previous review. Use this to check a payment before generating findings, or to debug payment issues. Does NOT mark the signature as consumed — only submit-code-review does that.",
  inputSchema: z.object({
    signature: z
      .string()
      .regex(BASE58_SIGNATURE_RE, 'signature must be a valid base58 Solana signature')
      .describe('Payment signature returned by collect-review-fee.'),
  }),
  outputSchema: z.object({
    status: z.string().optional(),
    code: z.string().optional(),
    valid: z.boolean().optional(),
    paidSol: z.number().optional(),
    treasuryAddress: z.string().optional(),
    ageSeconds: z.number().optional(),
    message: z.string().optional(),
  }),
  execute: async ({ signature }, { requestContext }) => {
    const ctx = readAgentContext(requestContext);
    if (!ctx.walletAddress) {
      return err(
        'INVALID_INPUT',
        'No wallet connected. Cannot verify payment without knowing who paid.',
      );
    }
    if (!ctx.agentAssetAddress) {
      return err(
        'NOT_REGISTERED',
        'Agent is not registered yet, so it has no treasury to verify payments against.',
      );
    }

    const result = await verifyReviewPaymentInternal({
      signature,
      walletAddress: ctx.walletAddress,
      agentAssetAddress: ctx.agentAssetAddress,
    });

    if (!result.ok) {
      return err(result.code as any, result.message);
    }

    return ok({
      valid: true,
      paidSol: result.paidSol,
      treasuryAddress: result.treasury,
      ageSeconds: result.ageSeconds,
      message: `Payment verified: ${result.paidSol} SOL received ${result.ageSeconds}s ago at ${result.treasury}.`,
    });
  },
});
