import { configDefaults, defineConfig } from 'vitest/config';

// QR search over full-size screenshots is CPU heavy; give slow machines room.
// The browser test has its own config: `npm run test:browser`.
export default defineConfig({ test: { testTimeout: 30_000, exclude: [...configDefaults.exclude, 'test/browser/**'] } });
