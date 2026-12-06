/**
 * The kernel's own tables, in the `cynderblok` schema. Their migrations are in
 * `packages/cynderblok/migrations`; the functions and the trigger are `--custom` migrations
 * there (see ADR 0001, "Data layer").
 *
 * The `cynderblok` schema object is not exported, so drizzle-kit does not emit its
 * `CREATE SCHEMA`. The migration runner creates the schema before any migration, because its
 * history table lives there, so a generated `CREATE SCHEMA` would fail.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgPolicy,
  pgSchema,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

const cynderblok = pgSchema('cynderblok');

/** The transaction's tenant, set by `withTenant`. Null, which matches no row, when unset. */
export const currentTenantId = sql`cynderblok.current_tenant_id()`;
/** The principal ids the transaction acts as, set by `withTenant`. Empty when unset. */
export const currentReach = sql`cynderblok.current_reach()`;

/** Postgres grants nothing without one permissive policy. Every real check is restrictive. */
const tenantRows = () =>
  pgPolicy('tenant_rows', { as: 'permissive', for: 'all', using: sql`true`, withCheck: sql`true` });

/** A business whose data the app holds. The app role sees only its transaction's tenant;
 * the owner, which creates tenants, is not bound by RLS. */
export const tenant = cynderblok.table(
  'tenant',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('tenant_id_check', sql`${t.id} <> ''`),
    tenantRows(),
    pgPolicy('tenant_isolation', {
      as: 'restrictive',
      for: 'all',
      using: sql`id = ${currentTenantId}`,
      withCheck: sql`id = ${currentTenantId}`,
    }),
  ],
);

/**
 * A user, a group, or everyone in a tenant. An access level stores principal ids, so
 * "everyone" is an explicit principal, added with each tenant, and an empty access level
 * never means public.
 */
export const principal = cynderblok.table(
  'principal',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenant.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['user', 'group', 'everyone'] }).notNull(),
    ref: text('ref'),
  },
  (t) => [
    check('principal_kind_check', sql`${t.kind} in ('user', 'group', 'everyone')`),
    check('principal_ref_check', sql`(${t.kind} = 'everyone') = (${t.ref} is null)`),
    unique('principal_tenant_id_kind_ref_key').on(t.tenantId, t.kind, t.ref).nullsNotDistinct(),
    index('principal_tenant_id_idx').on(t.tenantId),
    tenantRows(),
    pgPolicy('tenant_isolation', {
      as: 'restrictive',
      for: 'all',
      using: sql`tenant_id = ${currentTenantId}`,
      withCheck: sql`tenant_id = ${currentTenantId}`,
    }),
  ],
);
