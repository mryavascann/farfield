/**
 * Create (or check and top up) the demo organization on TESTNET.
 *   npm run setup            reuse .farfield/org.json when it still works
 *   npm run setup -- --fresh new keys and a new contract
 */
import { explorerTxUrl } from '../src/core/network';
import { ensureOrganization } from './lib/setup';

ensureOrganization({ fresh: process.argv.includes('--fresh') }).then(
  (org) => {
    console.log(`contract ${org.contractId}`);
    for (const [step, hash] of Object.entries(org.setupTxs)) console.log(`${step.padEnd(12)} ${explorerTxUrl(hash)}`);
    process.exit(0);
  },
  (err: unknown) => {
    console.error('setup failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
