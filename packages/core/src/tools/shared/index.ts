import { withAuth } from '@metaplex-agent/shared';
import { getBalance } from './get-balance.js';
import { getTransaction } from './get-transaction.js';
import { sleep } from './sleep.js';
import { registerAgent } from './register-agent.js';
import { delegateExecution } from './delegate-execution.js';

/**
 * Shared tools wired into the code-review agent. Trading / token-launch tools
 * (swap, buyback, sell, launch, token balances, token price/metadata) ship with
 * the upstream Metaplex template but are intentionally NOT exported here — a
 * code-review agent has no reason to trade on the user's behalf, and removing
 * them shrinks the LLM's surface area.
 */
export const sharedTools = {
  getBalance:        withAuth(getBalance, 'public'),
  getTransaction:    withAuth(getTransaction, 'public'),
  sleep:             withAuth(sleep, 'public'),
  registerAgent:     withAuth(registerAgent, 'owner'),
  delegateExecution: withAuth(delegateExecution, 'owner'),
};

export {
  getBalance,
  getTransaction,
  sleep,
  registerAgent,
  delegateExecution,
};
