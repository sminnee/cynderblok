# Cynderblok

A framework (`packages/cynderblok`) and its example apps (`examples/`). Read
`docs/adr/0001-cynderblok-architecture.md` for the design and `CONTEXT.md` for the terms.

## Commands

Node 24 (`source ~/.nvm/nvm.sh` if `node` is older). Postgres must be up: `mael env start db`.

- `pnpm check`: build, typecheck, lint, tests, the kernel's `db generate --check`, then
  `sales-crm`'s migrate, `db check` and `db generate --check`.
- The kernel's own tables are in `packages/cynderblok/src/schema/cynderblok.ts`. After a change
  there, run `node bin/cynderblok.js db generate --name <change>` in `packages/cynderblok`. When
  a kernel function or trigger changes, run `db generate --custom --name <change>` there and
  write the SQL.
- `pnpm --filter cynderblok test`: the kernel tests. Each test file gets its own throwaway database.
- In `examples/sales-crm`: `pnpm exec cynderblok db generate | migrate | check`. After a change
  to `src/db/schema.ts`, run `db generate --name <change>` and commit the migration it writes.

## Rules

- App code never gets a root database handle. It uses `withTenant` from `cynderblok/db`, and never
  imports `pg`, a Drizzle driver (`drizzle-orm/node-postgres`), `drizzle-kit` or
  `cynderblok/ops`. The `app` lint config enforces this.
- Every `public` table is declared in the schema file as a `tenantTable` (with `tenantId: tenantId()`)
  or a `sharedTable` (with a reason). `cynderblok db check` fails otherwise.
- Migrations come from `db generate`. Never edit the `migration.sql` it writes, except to fill in
  a `db generate --custom` one, which is how a backfill is written. When it asks
  rename-or-create, answer with `--hints` after checking what the change means. Pass
  `--allow-data-loss` only when the user has agreed to lose that data.
- Build SQL with Drizzle's query builder or the `sql` tag, never by concatenation. Only kernel code
  sets `app.tenant_id` or `app.reach`, with a `no-unsafe-sql` disable comment that gives the reason.
- Migrations only go forward. A fix is a new migration. No migration names a role: `db migrate`
  grants the app role in code.
- Example apps import only `cynderblok`'s public entries, never `../../packages/...` paths.
- Kernel source imports relative files with `.ts` extensions; the build rewrites them.
