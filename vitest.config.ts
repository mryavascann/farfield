import { defineConfig } from 'vitest/config';

// QR search over full-size screenshots is CPU heavy; give slow machines room.
export default defineConfig({ test: { testTimeout: 30_000 } });
