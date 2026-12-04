import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import { configs } from './index.ts';

const lintApp = (code: string) =>
  new Linter({ configType: 'flat' })
    .verify(code, [
      { languageOptions: { ecmaVersion: 'latest', sourceType: 'module' } },
      configs.app as Linter.Config,
    ])
    .map((m) => m.ruleId);

describe('the app config', () => {
  it.each([
    ["import pg from 'pg';", 'no-restricted-imports'],
    ["import { drizzle } from 'drizzle-orm/node-postgres';", 'no-restricted-imports'],
    ["import { drizzle } from 'drizzle-orm/postgres-js';", 'no-restricted-imports'],
    ["import { generate } from 'drizzle-kit';", 'no-restricted-imports'],
    ["import { runMigrations } from 'cynderblok/ops';", 'no-restricted-imports'],
    ['pool.query(`select * from lead where id = ${id}`);', 'cynderblok/no-unsafe-sql'],
  ])('reports %s', (code, rule) => {
    expect(lintApp(code)).toEqual([rule]);
  });

  it('allows the query builder, the column types and the kernel entries', () => {
    expect(
      lintApp(
        [
          "import { eq, sql } from 'drizzle-orm';",
          "import { text } from 'drizzle-orm/pg-core';",
          "import { createTenantDatabase } from 'cynderblok/db';",
          "import { tenantTable } from 'cynderblok/schema';",
        ].join('\n'),
      ),
    ).toEqual([]);
  });
});
