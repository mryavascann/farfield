import { defineConfig } from 'vitest/config';

// `npm run test:browser`: the built pages in an installed Chrome or Edge. Kept out of `npm test`.
export default defineConfig({ test: { include: ['test/browser/**/*.test.ts'], testTimeout: 40_000, hookTimeout: 90_000 } });
