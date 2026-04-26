import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import {
  BASE58_SIGNATURE_RE,
  err,
  markPaymentConsumed,
  ok,
  readAgentContext,
  toToolError,
} from '@metaplex-agent/shared';
import { verifyReviewPaymentInternal } from './verify-review-payment.js';

const Severity = z.enum(['critical', 'high', 'medium', 'low', 'info']);
const Category = z.enum([
  'security',
  'correctness',
  'ux',
  'code-quality',
  'performance',
  'best-practice',
]);

const Finding = z.object({
  id: z.string().min(1).describe('Short stable id, e.g. "missing-signer-check".'),
  title: z.string().min(1).max(120),
  severity: Severity,
  category: Category,
  file: z.string().optional().describe('File path or URL the finding is anchored to.'),
  lines: z
    .string()
    .optional()
    .describe('Line range like "42" or "42-58". Optional but strongly preferred.'),
  description: z
    .string()
    .min(1)
    .describe('What the issue is and why it matters. 1-3 short paragraphs.'),
  recommendation: z
    .string()
    .min(1)
    .describe('Concrete remediation. Code snippets where useful.'),
});

export const submitCodeReview = createTool({
  id: 'submit-code-review',
  description:
    "Deliver the final structured Solana code review report to the user. REQUIRES a valid payment signature from collect-review-fee — the tool re-verifies the payment on-chain (amount, payer, freshness, not-yet-redeemed) before accepting findings, and atomically marks the signature as consumed on success. ALWAYS produce findings for security, correctness, UX, code quality, performance, and best practices. If the program looks clean in a category, include an `info`-severity finding saying so rather than omitting the category. Sort findings by severity (critical first).",
  inputSchema: z.object({
    paymentSignature: z
      .string()
      .regex(BASE58_SIGNATURE_RE, 'paymentSignature must be a valid base58 Solana signature')
      .describe('Signature returned by collect-review-fee.'),
    targetSummary: z
      .string()
      .min(1)
      .max(500)
      .describe('One-sentence description of what was reviewed (e.g. "Anchor escrow program at github.com/foo/bar/escrow.rs").'),
    overallAssessment: z
      .string()
      .min(1)
      .max(2000)
      .describe('2-5 sentence executive summary: is this safe to deploy? Top concerns?'),
    findings: z
      .array(Finding)
      .min(1)
      .max(100)
      .describe('Structured findings. Cover all six categories.'),
    sourcesReviewed: z
      .array(z.string())
      .min(1)
      .describe('URLs or file paths actually reviewed. Lying here is grounds for refunding the user.'),
  }),
  outputSchema: z.object({
    status: z.string().optional(),
    code: z.string().optional(),
    paymentSignature: z.string().optional(),
    paidSol: z.number().optional(),
    findingsCount: z.number().optional(),
    severityBreakdown: z
      .object({
        critical: z.number(),
        high: z.number(),
        medium: z.number(),
        low: z.number(),
        info: z.number(),
      })
      .optional(),
    report: z.any().optional(),
    message: z.string().optional(),
  }),
  execute: async (
    { paymentSignature, targetSummary, overallAssessment, findings, sourcesReviewed },
    { requestContext },
  ) => {
    const ctx = readAgentContext(requestContext);

    if (!ctx.walletAddress) {
      return err(
        'INVALID_INPUT',
        'No wallet connected. The agent cannot deliver a paid report without knowing who paid.',
      );
    }
    if (!ctx.agentAssetAddress) {
      return err(
        'NOT_REGISTERED',
        'Agent is not registered yet, so it has no treasury to verify payments against.',
      );
    }

    try {
      const verification = await verifyReviewPaymentInternal({
        signature: paymentSignature,
        walletAddress: ctx.walletAddress,
        agentAssetAddress: ctx.agentAssetAddress,
      });

      if (!verification.ok) {
        return err(verification.code as any, verification.message);
      }

      // Mark consumed AFTER verification but BEFORE returning so a retry with
      // the same signature on a transient failure cannot double-spend.
      markPaymentConsumed(paymentSignature);

      const breakdown = {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        info: 0,
      };
      for (const f of findings) breakdown[f.severity] += 1;

      const sortOrder: Record<string, number> = {
        critical: 0,
        high: 1,
        medium: 2,
        low: 3,
        info: 4,
      };
      const sorted = [...findings].sort(
        (a, b) => sortOrder[a.severity] - sortOrder[b.severity],
      );

      return ok({
        paymentSignature,
        paidSol: verification.paidSol,
        findingsCount: findings.length,
        severityBreakdown: breakdown,
        report: {
          targetSummary,
          overallAssessment,
          sourcesReviewed,
          findings: sorted,
        },
        message: `Code review delivered. ${findings.length} findings (` +
          `${breakdown.critical} critical, ${breakdown.high} high, ${breakdown.medium} medium, ` +
          `${breakdown.low} low, ${breakdown.info} info). Payment ${verification.paidSol} SOL ` +
          `redeemed.`,
      });
    } catch (error) {
      console.error('[submit-code-review]', error);
      const { code, message } = toToolError(error);
      return err(code, `Failed to submit code review: ${message}`);
    }
  },
});
