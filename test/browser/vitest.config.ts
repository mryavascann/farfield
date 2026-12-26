import { defineConfig } from 'vitest/config';

// `npm run test:browser`: the built pages in an installed Chrome or Edge, one browser at a time. Kept out of `npm test`.
export default defineConfig({ test: { include: ['test/browser/**/*.test.ts'], testTimeout: 300_000, hookTimeout: 300_000, fileParallelism: false } });
