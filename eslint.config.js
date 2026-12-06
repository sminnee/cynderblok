// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import cynderblok from './packages/cynderblok/src/eslint/index.ts';

export default tseslint.config(
  { ignores: ['**/dist/', '**/node_modules/', '**/*.generated.ts', '.drafts/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['packages/cynderblok/**/*.ts'], ...cynderblok.configs.kernel },
  { files: ['examples/*/src/**/*.ts'], ...cynderblok.configs.app },
);
