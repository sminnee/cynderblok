# 0001: The Cynderblok architecture

- Status: accepted
- Date: 2026-12-04

## Context

Cynderblok is a framework for small businesses that run their own app. A typical app is a
non-commercial clone of a B2B SaaS tool: a CRM, a job tracker, a booking book. It is small and
gets little traffic, but its data is critical to the business, and much of its code is written
with AI agents.

So the framework puts its safety where an agent cannot quietly undo it: in the database, in lint
rules, and in checks that run in CI. App code gets a small surface to work with, and that
surface is hard to misuse.

"Task N" refers to the build order in the [docs index](../README.md#subsystems).

## Decisions

### Purpose and scope

- One business per deployment is the common case, but an app may serve many. An app declares
  its **tenancy**, `multi` (the default) or `single`, in `cynderblok.config.json` for
  `db migrate` and to `createTenantDatabase` for `withTenant`.
  - A single-tenant app has the same tables, keys and policies, with one tenant, `default`, that
    `db migrate` creates. Its `withTenant` needs no `tenantId`, and fails at once if that tenant
    is missing.
  - So the kernel has one code path. An app can become multi-tenant later without touching its
    data; adding `tenant_id` to every table and foreign key is the costly direction.
  - The cost is a `tenant_id` column and composite foreign keys in apps that never need them.
  - Rejected for now: single-tenant tables without `tenant_id`, and a tenancy plugin. Each means
    two table shapes, two sets of check rules and kernel tables that depend on the mode.
- We say tenant, not organization: `cynderblok.tenant`, `tenant_id`, `app.tenant_id`. Better
  Auth keeps its own word and maps onto it.
- An app is small, low-traffic and holds critical data. We pick boring, well-supported parts over
  fast ones.

### Repository layout

- The repo is the framework. It publishes one package, `cynderblok`, and holds example apps under
  `examples/`. The first is `examples/sales-crm`.
- An example installs `cynderblok` as a real app would (`workspace:^`), and imports only its public
  entries.

### Kernel and app layers

- The **kernel** is the `cynderblok` package. The **app layer** is an app's own code: its
  schema, migrations, API handlers and screens.
- From the kernel, app code imports only the public entries: `cynderblok/db` and
  `cynderblok/schema` now, more per task. From Drizzle, it imports only `drizzle-orm` and
  `drizzle-orm/pg-core`. It never imports `cynderblok/ops`, `pg`, `drizzle-kit` or a Drizzle
  driver such as `drizzle-orm/node-postgres`. The `app` lint config enforces this.

### Distribution

- `drizzle-orm` is a peer dependency, so an app and the kernel share one copy and one set of
  types.
- One package, one version for every part. A security fix reaches an app by one version bump, and
  the `cynderblok` command never drifts from the kernel an app uses.
- Its parts are subpath entries: `cynderblok/db` (the app API), `cynderblok/schema` (the table
  helpers), `cynderblok/ops` (migrate, check, generate, test helpers), `cynderblok/eslint` (the
  rule and the `kernel` and `app` configs). There is no root entry.
- `npx cynderblok init` (task 5) downloads the same package to start a new app, which then
  depends on it. UI libraries are peer dependencies, so `npx cynderblok` pulls only server
  dependencies.

### Data layer

- Postgres 18, with row-level security (RLS) on every app table. The kernel uses nothing newer
  than Postgres 16.
- The kernel owns the `cynderblok` schema: the `tenant` and `principal` tables and the functions
  the policies call. Every app table goes in `public`. The kernel declares its tables in Drizzle
  too (`packages/cynderblok/src/schema/cynderblok.ts`), so its migrations are written by
  `db generate`, and `tenantId()` references `tenant` as a typed table. drizzle-kit does not model
  functions or triggers, so those are `--custom` migrations beside the generated ones.
- **Two roles.** The owner role runs migrations and owns every table. Each app has an app role,
  named for the app (`sales_crm`). The app role owns no table, cannot bypass RLS and cannot change
  the schema. `cynderblok db migrate` creates it from the user and password in `DATABASE_URL`,
  and grants its rights in code after every run, so no migration names a role.
- **One entry point.** App code reaches the database only through
  `withTenant({ tenantId, reach }, fn)` (`withTenant({ reach }, fn)` in a single-tenant app):
  one transaction, as the app role, that sees and writes the rows of one tenant. The
  kernel keeps the root Drizzle handle in a closure and never exports it.
- **Declared schema.** An app declares its tables in one TypeScript file with Drizzle, the source
  of truth for the schema and for the types. An agent edits the state it wants, which it does
  better than keep track of a list of `alter` statements. Kysely with hand-written `.sql`
  migrations was rejected: a migration does not show the columns a table ends up with. Prisma was rejected: its
  schema cannot declare RLS policies.
- **Tenant tables.** `tenantTable('t', { tenantId: tenantId(), ... })` from `cynderblok/schema` is
  Drizzle's `pgTable` plus RLS, the policies, and a `unique (tenant_id, id)` key (a `tenant_id` index
  when there is no `id`). The `tenantId` column is required by type and defaults to the current
  tenant. `withTenant` sets `app.tenant_id` for its transaction only. With no setting, a
  query sees no row and an insert fails.
- **RLS binds the app role, not the owner.** RLS is enabled, not forced. The owner owns every
  table and runs migrations, so it sees every tenant's rows and can backfill them. On a
  managed host the owner is not a superuser, and forced RLS would make a backfill touch no rows.
- **Restrictive policies.** Each tenant table has one permissive policy, `USING (true)`, because
  Postgres grants nothing without one. Every real check is a restrictive policy, which Postgres ANDs
  with every other policy. A later policy can only narrow access, never widen it.
- **Shared tables.** A lookup table the same for every tenant is declared with
  `sharedTable('t', { reason }, ...)`. It gets RLS and one policy, `shared_read`, for `select`
  only. `db check` and the grants recognise a shared table by that policy, and the app role can
  only read it.
- **Foreign keys within a tenant** name `(tenant_id, id)` (`tenantReference`), so a row cannot point
  at another tenant's row.
- **App migrations** are SQL written by `cynderblok db generate`, which wraps `drizzle-kit generate`
  (1.0 release candidate, pinned exactly). Each migration is a committed file that review reads.
  The diff is never applied straight to a live database: a rename and a drop plus an add look the
  same in a diff.
  - When drizzle-kit cannot tell a rename from a new column, `db generate` stops and lists the
    question. The agent answers with `--hints` and runs it again. drizzle-kit 0.31 can only ask
    at a terminal, which is why we use the release candidate.
  - `db generate` refuses a migration that drops a table or a column, or changes a column's type,
    unless `--allow-data-loss` is passed. drizzle-kit never sees the database, so it cannot know
    the column is empty.
  - A data change, such as a backfill, is a hand-written migration made with
    `db generate --custom`.
  - `cynderblok db migrate` runs the migrations with its own small runner: the kernel's history
    first, then the app's, each in one transaction, recorded in `cynderblok.migration` with a
    checksum. It refuses a migration edited after it ran. Migrations only go forward: a fix is a
    new migration.
- **Types** come from the schema file, so there is no codegen step. `db generate --check` fails
  in CI when the schema has a change that no migration holds.

### Access model

Two checks, each in its own place:

- **Permission codes** such as `LEAD.EDIT` decide which actions a role may take. The API checks
  them (task 2).
- **Access levels** decide which rows a principal may see. A **principal** is a user, a group, or
  everyone in a tenant, each with an integer id in `cynderblok.principal`. A tenant table opts
  in by declaring `accessLevel: accessLevel()`, an `access_level int[]` column: the principals the
  row is shared with. A transaction's **reach** is the principals it acts as. A
  restrictive policy shows a row only when the two overlap (`&&`, with a GIN index).

Two rules guard against the usual mistakes of this model:

- No NULL-means-public. "Everyone in the tenant" is an explicit principal, created with the
  tenant. `access_level` is not null and not empty.
- A principal's tenant is a column, so the tenant policy covers principals too.

Until task 2, the caller of `withTenant` chooses the reach. From task 2, the server builds it from
the session.

### Guardrails

- **Lint.** `cynderblok/no-unsafe-sql` rejects SQL built by string concatenation or template
  literals, a dynamic `sql.raw`, `sql` called as a function, and any string that names a tenant
  setting. The `app` config also bans the root handle's imports.
- **No root handle.** As above.
- **Catalog check.** `cynderblok db check` reads the Postgres catalog and fails, naming the table,
  when an app table lacks its policies or index, or when the app role could get round RLS. CI runs
  it.
- **Generated permission tests** (task 2): one test per permission code and role, generated from
  their table.

### Sign-in and tenants

Better Auth, with its organization plugin, for sign-in, sessions, organizations, members and
invitations (task 2). Its organization maps onto `cynderblok.tenant`; task 2 checks the mapping.

### API layer

Hono with `@hono/zod-openapi`: REST, with Zod validation of every request and response. The typed
client is generated from its OpenAPI document with `openapi-fetch`, so a change to the API breaks
the client's build. Task 2's plan may revisit this.

### Browser app

A React single-page app: Vite, TanStack Router and TanStack Query, with cookie sessions. It is a
static site that talks only to the REST API.

### UI rules

- Three tiers: kernel primitives, kernel components built from them, and app screens built only
  from kernel components.
- Radix primitives styled with CSS Modules. Design tokens live in one file, with light and dark
  themes.
- App screens pass no `className` or `style`. Lint bans raw HTML elements in app screens. A new
  component goes into the kernel, not the app.
- Ladle stories (Storybook as a fallback): one story per component state, enforced in CI. The
  stories are the base of the accessibility and visual checks.

### Hosting

Render, deployed from a blueprint, for about $13 a month (task 5). The Render account uses
two-factor sign-in. A nightly `pg_dump` goes to a second provider, such as Cloudflare R2, with a
restore drill.

## Consequences

- An app developer declares tables and writes ordinary Drizzle queries. The rules that keep
  tenants apart live in the database and in CI, not in their code.
- App code can still reset `app.tenant_id` with `set_config` inside its own transaction: Postgres
  cannot stop a session changing its own setting. The lint rule reports it. In a single-tenant app the
  harm is small; in a multi-tenant app, review and the lint rule are the guard.
- We depend on a release candidate of drizzle-kit and drizzle-orm. Its folder layout for
  migrations may change before 1.0, and an upgrade is a deliberate change, not a caret bump.
- `db check` stays the guard. A table written by hand, or by an edited migration, still has to
  pass it.
- Render's database user may not be allowed to create roles. The fallback creates the app role
  once by hand.
- Each later task grows the kernel and `examples/sales-crm` together, so the example proves each
  part as it lands.
