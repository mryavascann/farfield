/**
 * Rewrite both evidence files and sync the documentation links from the last saved demo run (.farfield/runs/latest.json).
 *   npm run evidence
 */
import { writeEvidence } from './lib/evidence';

try {
  console.log(`Evidence written to ${writeEvidence(process.argv[2])}`);
} catch (e) {
  console.error('evidence failed:', e instanceof Error ? e.message : e);
  process.exit(1);
}
