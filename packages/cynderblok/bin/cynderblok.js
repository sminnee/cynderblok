#!/usr/bin/env node
// A stable bin target that exists before the first build, so pnpm can link it on install.
await import('../dist/cli/index.js');
