import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import {
  err,
  getConfig,
  ok,
  readAgentContext,
  toToolError,
} from '@metaplex-agent/shared';
import { findAssetSignerPda } from '@metaplex-foundation/mpl-core';
import { publicKey } from '@metaplex-foundation/umi';
import { createUmi } from '@metaplex-agent/shared';

export const quoteCodeReview = createTool({
  id: 'quote-code-review',
  description:
    "Quote the user the price for a Solana code review and the destination wallet they'll be paying into. Call this before asking the user to confirm payment. Does not move any funds.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    status: z.string().optional(),
    code: z.string().optional(),
    feeSol: z.number().optional(),
    feeLamports: z.string().optional(),
    treasuryAddress: z.string().optional(),
    paymentTtlSeconds: z.number().optional(),
    message: z.string().optional(),
  }),
  execute: async (_args, { requestContext }) => {
    try {
      const config = getConfig();
      const ctx = readAgentContext(requestContext);

      if (!ctx.agentAssetAddress) {
        return err(
          'NOT_REGISTERED',
          'Agent must be registered on the Metaplex Agent Registry before it can quote a price. Run register-agent first.',
        );
      }

      const umi = createUmi();
      const treasury = findAssetSignerPda(umi, {
        asset: publicKey(ctx.agentAssetAddress),
      })[0].toString();

      const lamports = BigInt(Math.round(config.REVIEW_FEE_SOL * 1_000_000_000));

      return ok({
        feeSol: config.REVIEW_FEE_SOL,
        feeLamports: lamports.toString(),
        treasuryAddress: treasury,
        paymentTtlSeconds: config.REVIEW_PAYMENT_TTL_SECONDS,
        message: `A Solana code review costs ${config.REVIEW_FEE_SOL} SOL, payable to the agent treasury (${treasury}). Use collect-review-fee to charge the connected wallet, then pass the returned signature to submit-code-review along with the findings. Payment must be redeemed within ${config.REVIEW_PAYMENT_TTL_SECONDS} seconds.`,
      });
    } catch (error) {
      console.error('[quote-code-review]', error);
      const { code, message } = toToolError(error);
      return err(code, `Failed to quote review fee: ${message}`);
    }
  },
});
