import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import {
  publicKey,
  sol,
  createNoopSigner,
} from '@metaplex-foundation/umi';
import { findAssetSignerPda } from '@metaplex-foundation/mpl-core';
import { transferSol as transferSolIx } from '@metaplex-foundation/mpl-toolbox';
import {
  createUmi,
  err,
  getConfig,
  ok,
  readAgentContext,
  submitOrSend,
  toToolError,
} from '@metaplex-agent/shared';

export const collectReviewFee = createTool({
  id: 'collect-review-fee',
  description:
    "Charge the user's connected wallet REVIEW_FEE_SOL for a Solana code review. Builds a SOL transfer to the agent's PDA treasury and sends it to the wallet for signing. Returns the on-chain signature, which MUST be passed to submit-code-review as proof of payment. Always call quote-code-review first and confirm the fee with the user before invoking this tool.",
  inputSchema: z.object({
    confirmPayment: z
      .literal(true)
      .describe(
        'Must be `true`. Set only after the user has explicitly agreed to pay the quoted fee. Never set this without affirmative user consent in the current turn.',
      ),
  }),
  outputSchema: z.object({
    status: z.string().optional(),
    code: z.string().optional(),
    signature: z.string().optional(),
    paidSol: z.number().optional(),
    treasuryAddress: z.string().optional(),
    message: z.string().optional(),
  }),
  execute: async ({ confirmPayment }, { requestContext }) => {
    if (confirmPayment !== true) {
      return err(
        'INVALID_INPUT',
        'collect-review-fee requires `confirmPayment: true`. Refusing to charge the user without consent.',
      );
    }

    const ctx = readAgentContext(requestContext);

    if (!ctx.walletAddress) {
      return err(
        'INVALID_INPUT',
        'No wallet connected. Ask the user to connect a wallet before charging the review fee.',
      );
    }
    if (!ctx.agentAssetAddress) {
      return err(
        'NOT_REGISTERED',
        'Agent is not registered yet. Run register-agent before collecting payment.',
      );
    }

    try {
      const config = getConfig();
      const umi = createUmi();

      const source = createNoopSigner(publicKey(ctx.walletAddress));
      const treasury = findAssetSignerPda(umi, {
        asset: publicKey(ctx.agentAssetAddress),
      })[0];

      const builder = transferSolIx(umi, {
        source,
        destination: treasury,
        amount: sol(config.REVIEW_FEE_SOL),
      });

      const signature = await submitOrSend(umi, builder, ctx, {
        message: `Pay ${config.REVIEW_FEE_SOL} SOL for a Solana code review`,
      });

      return ok({
        signature,
        paidSol: config.REVIEW_FEE_SOL,
        treasuryAddress: treasury.toString(),
        message: `Charged ${config.REVIEW_FEE_SOL} SOL. Pass this signature to submit-code-review when delivering the report: ${signature}`,
      });
    } catch (error) {
      console.error('[collect-review-fee]', error);
      const { code, message } = toToolError(error);
      return err(code, `Failed to collect review fee: ${message}`);
    }
  },
});
