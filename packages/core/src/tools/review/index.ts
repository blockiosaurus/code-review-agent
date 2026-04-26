import { withAuth } from '@metaplex-agent/shared';
import { quoteCodeReview } from './quote-code-review.js';
import { fetchProgramSource } from './fetch-program-source.js';
import { collectReviewFee } from './collect-review-fee.js';
import { verifyReviewPayment } from './verify-review-payment.js';
import { submitCodeReview } from './submit-code-review.js';

export const reviewTools = {
  quoteCodeReview:     withAuth(quoteCodeReview, 'public'),
  fetchProgramSource:  withAuth(fetchProgramSource, 'public'),
  collectReviewFee:    withAuth(collectReviewFee, 'public'),
  verifyReviewPayment: withAuth(verifyReviewPayment, 'public'),
  submitCodeReview:    withAuth(submitCodeReview, 'public'),
};

export {
  quoteCodeReview,
  fetchProgramSource,
  collectReviewFee,
  verifyReviewPayment,
  submitCodeReview,
};
