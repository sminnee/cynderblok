# Cynderblok

Rock solid vibe coding.

Cynderblok is a framework for small businesses that run their own app: a CRM, a job tracker, a
clone of the SaaS tool they would otherwise rent. The apps are small, but their data matters, so
Cynderblok puts its safety in the database and in CI, where an AI agent writing app code cannot
quietly undo it. See [ADR 0001](docs/adr/0001-cynderblok-architecture.md) for the whole design.

## Layout

```
packages/cynderblok/   the one published package: cynderblok/db, /schema, /ops, /eslint and the `cynderblok` command
  migrations/          the kernel's migrations, for the `cynderblok` schema
examples/sales-crm/    the first example app
docs/                  ADRs and the docs index; CONTEXT.md is the glossary
```

## Start dev

You need Node 24 (`nvm use`) and pnpm (`corepack enable`).

```sh
bin/install     # installs packages, builds the kernel, starts the shared Postgres, migrates sales-crm
pnpm check      # build, typecheck, lint, tests, the kernel's generate check, then sales-crm's migrate, db check and generate check
```

Under Maelstrom, copy `POSTGRES_PASSWORD` from `.env.example` into `.env`; each worktree gets its
own database. Elsewhere, set `DATABASE_URL` (the app role) and `DATABASE_OWNER_URL` (the owner).

## Write a tenant table

Declare the table in the app's schema file, `src/db/schema.ts`:

```ts
import { integer, text } from 'drizzle-orm/pg-core';
import { accessLevel, tenantId, tenantReference, tenantTable } from 'cynderblok/schema';

export const lead = tenantTable(
  'lead',
  {
    tenantId: tenantId(), // required: the tenant the row belongs to
    accessLevel: accessLevel(), // optional: share each row with chosen principals
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    title: text('title').notNull(),
    companyId: integer('company_id'),
  },
  (t) => [tenantReference(t, t.companyId, company)], // (tenant_id, company_id) -> company (tenant_id, id)
);
```

A lookup table that every tenant shares is a `sharedTable('country', { reason }, ...)`.

Then, in the app's directory, which holds `cynderblok.config.json` (`name`, and optionally
`schema`, `migrations` and `tenancy`):

```sh
pnpm cynderblok db generate --name add_lead   # writes migrations/<timestamp>_add_lead/migration.sql
pnpm cynderblok db migrate                    # kernel migrations, then the app's
pnpm cynderblok db check                      # fails, naming the table, if a public table lacks its policy
```

Commit the migration `db generate` writes. When it cannot tell a rename from a new column, it
stops and prints the question: answer with `--hints`. It refuses to drop a table or column, or
change a type, without `--allow-data-loss`. For a data change, `db generate --custom` writes an
empty migration to fill in.

Query through `withTenant`, the only database access app code gets:

```ts
import { createTenantDatabase, loadDatabaseUrl } from 'cynderblok/db';
import { lead } from './db/schema.ts';

const db = createTenantDatabase({ url: loadDatabaseUrl(process.env, 'my-app') });
const rows = await db.withTenant({ tenantId, reach }, (tx) => tx.select().from(lead));
```

An app that serves one business sets `"tenancy": "single"` in `cynderblok.config.json` and
passes `tenancy: 'single'` to `createTenantDatabase`. `db migrate` then creates its one tenant,
and `withTenant({ reach }, fn)` needs no `tenantId`. Its tables are the same, so it can become
multi-tenant later.

## Lint app code

```js
// eslint.config.js
import cynderblok from 'cynderblok/eslint';

export default [{ files: ['src/**/*.ts'], ...cynderblok.configs.app }];
```
