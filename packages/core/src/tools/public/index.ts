import { withAuth } from '@metaplex-agent/shared';
import { transferSol } from './transfer-sol.js';

/**
 * Public-mode-only tools. The code-review agent keeps `transferSol` so the
 * operator can issue a refund from the connected wallet if a review goes
 * sideways. The upstream template's `transferToken` is not exported because
 * the code-review agent has no need to move SPL tokens on the user's behalf.
 */
export const publicTools = {
  transferSol: withAuth(transferSol, 'public'),
};

export { transferSol };
