/**
 * The app's only way into the database: `withTenant`, one transaction scoped to one organization
 * and one reach, run as the app role. The root Drizzle handle stays inside this module.
 */
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgTransaction } from 'drizzle-orm/node-postgres';
import type { AnyRelations, EmptyRelations } from 'drizzle-orm/relations';
import pg from 'pg';
import { devDatabase } from '../dev-database.ts';

/** The principals and organization a tenant transaction acts for. */
export interface TenantScope {
  /** The organization whose rows the transaction sees and writes. */
  orgId: string;
  /** The principal ids the transaction acts as. A row with an access level is visible only when
   * its access level overlaps this list. Defaults to none. */
  reach?: readonly number[];
}

/** A Drizzle transaction, scoped to one organization. */
export type TenantTransaction<TRelations extends AnyRelations = EmptyRelations> =
  NodePgTransaction<TRelations>;

export interface TenantDatabase<TRelations extends AnyRelations = EmptyRelations> {
  /** Runs `fn` in one transaction that sees and writes only the rows of `scope.orgId`. When `fn`
   * throws, nothing it wrote is committed and the error reaches the caller. */
  withTenant<T>(
    scope: TenantScope,
    fn: (tx: TenantTransaction<TRelations>) => Promise<T>,
  ): Promise<T>;
  /** Closes the connection pool. */
  destroy(): Promise<void>;
}

export interface TenantDatabaseOptions<TRelations extends AnyRelations = EmptyRelations> {
  /** A connection URL for the app role. */
  url: string;
  /** The most connections the pool opens. */
  maxConnections?: number;
  /** Drizzle relations, for `tx.query`. */
  relations?: TRelations;
}

export function createTenantDatabase<TRelations extends AnyRelations = EmptyRelations>(
  options: TenantDatabaseOptions<TRelations>,
): TenantDatabase<TRelations> {
  const pool = new pg.Pool({ connectionString: options.url, max: options.maxConnections ?? 10 });
  const root = drizzle({
    client: pool,
    ...(options.relations ? { relations: options.relations } : {}),
  });

  return {
    async withTenant(scope, fn) {
      const { orgId, reach } = validateScope(scope);
      return root.transaction(async (tx) => {
        // The settings last for this transaction only.
        await tx.execute(
          // eslint-disable-next-line cynderblok/no-unsafe-sql -- the kernel sets the tenant settings
          sql`select set_config('app.org_id', ${orgId}, true), set_config('app.reach', ${reach}, true)`,
        );
        return fn(tx as TenantTransaction<TRelations>);
      });
    },
    destroy: () => pool.end(),
  };
}

function validateScope(scope: TenantScope): { orgId: string; reach: string } {
  if (typeof scope?.orgId !== 'string' || scope.orgId.trim() === '') {
    throw new TypeError('withTenant needs a non-empty orgId');
  }
  const reach = scope.reach ?? [];
  // Principal ids are Postgres int: kernel.current_reach() casts the setting to int[].
  const isInt = (id: number) => Number.isInteger(id) && id >= -(2 ** 31) && id < 2 ** 31;
  if (!Array.isArray(reach) || !reach.every(isInt)) {
    throw new TypeError('withTenant needs reach to be a list of integer principal ids');
  }
  // An array literal Postgres reads as int[], e.g. {1,2,3}.
  return { orgId: scope.orgId, reach: `{${reach.join(',')}}` };
}

/**
 * The app role's connection URL: `DATABASE_URL`, or in dev one built for this worktree's
 * database (see `dev-database.ts`). Under `NODE_ENV=production`, `DATABASE_URL` must be set. The
 * owner's URL is not here: the app process never needs it.
 */
export function loadDatabaseUrl(env: NodeJS.ProcessEnv, appName: string): string {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const { host, database, role } = devDatabase(env, appName, 'DATABASE_URL');
  return `postgres://${role}:${role}@${host}/${database}`;
}
