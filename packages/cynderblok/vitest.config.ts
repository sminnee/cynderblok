import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Dev runs read the worktree's .env for DB_PORT and POSTGRES_PASSWORD. CI sets the URLs instead.
const envFile = new URL('../../.env', import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
