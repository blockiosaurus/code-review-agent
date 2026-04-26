import { sharedTools } from './shared/index.js';
import { publicTools } from './public/index.js';
import { reviewTools } from './review/index.js';

export const publicAgentTools = {
  ...sharedTools,
  ...publicTools,
  ...reviewTools,
};

// Autonomous mode keeps the bootstrap + read-only tools but drops the review
// flow: there's no connected user wallet to charge, so the payment-gated
// review tools are not meaningful in that mode.
export const autonomousAgentTools = {
  ...sharedTools,
};

export { sharedTools, publicTools, reviewTools };

export const publicToolNames = Object.keys(publicAgentTools);
export const autonomousToolNames = Object.keys(autonomousAgentTools);
