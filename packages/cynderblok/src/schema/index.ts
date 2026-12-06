/**
 * Table definitions for an app's Drizzle schema. `tenantTable` and `sharedTable` wrap Drizzle's
 * `pgTable` and add the policies, keys and indexes that `cynderblok db check` requires, so an
 * app's schema file shows every column a table has. `cynderblok db generate` turns the schema
 * into SQL migrations.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  unique,
  type AnyPgColumn,
  type AnyPgColumnBuilder,
  type ExtraConfigColumn,
  type PgBuildExtraConfigColumns,
  type PgTableExtraConfigValue,
} from 'drizzle-orm/pg-core';
import { currentTenantId, currentReach, tenant } from './cynderblok.ts';

/** The tenant a row belongs to. It defaults to the transaction's tenant, so an
 * insert inside `withTenant` never names it. Every tenant table has one, as `tenantId`. */
export const tenantId = () =>
  text('tenant_id')
    .notNull()
    .default(currentTenantId)
    .references(() => tenant.id);

/** The principals a row is shared with. A row is visible only to a transaction whose reach
 * overlaps it. Declare it as `accessLevel` to opt a tenant table into row-level sharing. */
export const accessLevel = () => integer('access_level').array().notNull();

type TenantColumns = { tenantId: ReturnType<typeof tenantId> } & Record<string, AnyPgColumnBuilder>;
type ExtraConfig<TColumns extends Record<string, AnyPgColumnBuilder>> = (
  self: PgBuildExtraConfigColumns<TColumns>,
) => PgTableExtraConfigValue[];

/**
 * A table whose rows belong to one tenant. Its columns must include `tenantId: tenantId()`, and
 * may include `accessLevel: accessLevel()`. It gets:
 *
 * - RLS, a permissive `tenant_rows` policy, and a restrictive `tenant_isolation` policy on
 *   `tenant_id = cynderblok.current_tenant_id()`;
 * - `unique (tenant_id, id)` when it has an `id` column, so `tenantReference` can point at it, and
 *   otherwise an index on `tenant_id`;
 * - with `accessLevel`: a restrictive `access_level` policy on
 *   `access_level && cynderblok.current_reach()`, a non-empty check and a GIN index.
 */
export function tenantTable<TName extends string, TColumns extends TenantColumns>(
  name: TName,
  columns: TColumns,
  extra?: ExtraConfig<TColumns>,
) {
  return pgTable(name, columns, (self) => {
    const t = self as unknown as Record<string, ExtraConfigColumn | undefined>;
    const rules: PgTableExtraConfigValue[] = [
      // Postgres grants nothing without one permissive policy. Every real check is restrictive.
      pgPolicy('tenant_rows', {
        as: 'permissive',
        for: 'all',
        using: sql`true`,
        withCheck: sql`true`,
      }),
      pgPolicy('tenant_isolation', {
        as: 'restrictive',
        for: 'all',
        using: sql`tenant_id = ${currentTenantId}`,
        withCheck: sql`tenant_id = ${currentTenantId}`,
      }),
      t.id
        ? unique(`${name}_tenant_id_id_key`).on(t.tenantId!, t.id)
        : index(`${name}_tenant_id_idx`).on(t.tenantId!),
    ];
    if (t.accessLevel) {
      rules.push(
        pgPolicy('access_level', {
          as: 'restrictive',
          for: 'all',
          using: sql`access_level && ${currentReach}`,
          withCheck: sql`access_level && ${currentReach}`,
        }),
        // An empty access level overlaps no reach. Refuse it where RLS does not apply too.
        check(`${name}_access_level_check`, sql`cardinality(access_level) > 0`),
        index(`${name}_access_level_idx`).using('gin', t.accessLevel),
      );
    }
    return [...rules, ...(extra?.(self) ?? [])];
  });
}

/**
 * A lookup table that is the same for every tenant, such as a list of countries. The app
 * role can only read it: it gets RLS and one `shared_read` policy for `select`. `reason` says
 * why its rows belong to no tenant; review reads it.
 */
export function sharedTable<
  TName extends string,
  TColumns extends Record<string, AnyPgColumnBuilder>,
>(name: TName, options: { reason: string }, columns: TColumns, extra?: ExtraConfig<TColumns>) {
  if (!options.reason.trim()) throw new Error(`sharedTable ${name} needs a reason`);
  return pgTable(name, columns, (self) => [
    pgPolicy('shared_read', { as: 'permissive', for: 'select', using: sql`true` }),
    ...(extra?.(self) ?? []),
  ]);
}

/** A foreign key that stays inside the tenant: `(tenant_id, column)` references the
 * target's `(tenant_id, id)`, so a row cannot point at another tenant's row. */
export function tenantReference(
  self: { tenantId: ExtraConfigColumn },
  column: ExtraConfigColumn,
  target: { tenantId: AnyPgColumn; id: AnyPgColumn },
) {
  return foreignKey({
    columns: [self.tenantId, column],
    foreignColumns: [target.tenantId, target.id],
  });
}
