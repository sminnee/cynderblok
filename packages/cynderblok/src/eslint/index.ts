/**
 * The `cynderblok` ESLint plugin and its two configs. `kernel` turns on `no-unsafe-sql`. `app`
 * also keeps the root database handle out of app source.
 */
import type { TSESLint } from '@typescript-eslint/utils';
import { noUnsafeSql } from './no-unsafe-sql.ts';

export const plugin = {
  meta: { name: 'cynderblok' },
  rules: { 'no-unsafe-sql': noUnsafeSql },
} satisfies TSESLint.FlatConfig.Plugin;

const kernel: TSESLint.FlatConfig.Config = {
  name: 'cynderblok/kernel',
  plugins: { cynderblok: plugin },
  rules: { 'cynderblok/no-unsafe-sql': 'error' },
};

const rootHandle = 'App code reaches the database only through withTenant from cynderblok/db.';

const app: TSESLint.FlatConfig.Config = {
  name: 'cynderblok/app',
  plugins: { cynderblok: plugin },
  rules: {
    'cynderblok/no-unsafe-sql': 'error',
    'no-restricted-imports': [
      'error',
      {
        paths: [
          { name: 'pg', message: rootHandle },
          { name: 'pg-pool', message: rootHandle },
          { name: 'postgres', message: rootHandle },
          { name: 'drizzle-kit', message: 'Run cynderblok db generate instead.' },
          {
            name: 'cynderblok/ops',
            message: 'cynderblok/ops connects as the owner. Use it in scripts and tests only.',
          },
        ],
        // Drizzle's drivers open a root handle. The query builder (`drizzle-orm`) and the column
        // types (`drizzle-orm/pg-core`) stay allowed.
        patterns: [
          { group: ['drizzle-orm/*', '!drizzle-orm/pg-core'], message: rootHandle },
          { group: ['pg/*'], message: rootHandle },
        ],
      },
    ],
  },
};

export const configs = { kernel, app };

export default { ...plugin, configs };
