/**
 * The app's only way into the database: `withTenant`, one transaction scoped to one tenant
 * and one reach, run as the app role. The root Drizzle handle stays inside this module.
 */
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgTransaction } from 'drizzle-orm/node-postgres';
import type { AnyRelations, EmptyRelations } from 'drizzle-orm/relations';
import pg from 'pg';
import { devDatabase } from '../dev-database.ts';

/** Whether an app serves many tenants or one. See ADR 0001, "Purpose and scope". */
export type Tenancy = 'multi' | 'single';

/** The id of the one tenant of a single-tenant app. */
export const SINGLE_TENANT_ID = 'default';

/** The principals and tenant a tenant transaction acts for. */
export interface TenantScope {
  /** The tenant whose rows the transaction sees and writes. */
  tenantId: string;
  /** The principal ids the transaction acts as. A row with an access level is visible only when
   * its access level overlaps this list. Defaults to none. */
  reach?: readonly number[];
}

/** The scope of a single-tenant app's transaction: the tenant is always `SINGLE_TENANT_ID`. */
export interface SingleTenantScope {
  tenantId?: typeof SINGLE_TENANT_ID;
  reach?: readonly number[];
}

type ScopeOf<TTenancy extends Tenancy> = TTenancy extends 'single'
  ? SingleTenantScope
  : TenantScope;

/** A Drizzle transaction, scoped to one tenant. */
export type TenantTransaction<TRelations extends AnyRelations = EmptyRelations> =
  NodePgTransaction<TRelations>;

export interface TenantDatabase<
  TRelations extends AnyRelations = EmptyRelations,
  TTenancy extends Tenancy = 'multi',
> {
  /** Runs `fn` in one transaction that sees and writes only the rows of one tenant. When `fn`
   * throws, nothing it wrote is committed and the error reaches the caller. */
  withTenant<T>(
    scope: ScopeOf<TTenancy>,
    fn: (tx: TenantTransaction<TRelations>) => Promise<T>,
  ): Promise<T>;
  /** Closes the connection pool. */
  destroy(): Promise<void>;
}

export interface TenantDatabaseOptions<
  TRelations extends AnyRelations = EmptyRelations,
  TTenancy extends Tenancy = 'multi',
> {
  /** A connection URL for the app role. */
  url: string;
  /** `single` for an app with one tenant. Default `multi`. Match the app's
   * `cynderblok.config.json`, whose `tenancy` tells `db migrate` to create the one tenant. */
  tenancy?: TTenancy;
  /** The most connections the pool opens. */
  maxConnections?: number;
  /** Drizzle relations, for `tx.query`. */
  relations?: TRelations;
}

export function createTenantDatabase<
  TRelations extends AnyRelations = EmptyRelations,
  TTenancy extends Tenancy = 'multi',
>(options: TenantDatabaseOptions<TRelations, TTenancy>): TenantDatabase<TRelations, TTenancy> {
  const tenancy: Tenancy = options.tenancy ?? 'multi';
  const pool = new pg.Pool({ connectionString: options.url, max: options.maxConnections ?? 10 });
  const root = drizzle({
    client: pool,
    ...(options.relations ? { relations: options.relations } : {}),
  });

  // A single-tenant app whose config says multi never gets its tenant from `db migrate`. Its
  // reads would then return nothing, silently, so the first transaction checks.
  let tenantFound = tenancy === 'multi';

  return {
    async withTenant(scope, fn) {
      const { tenantId, reach } = validateScope(scope, tenancy);
      return root.transaction(async (tx) => {
        // The settings last for this transaction only.
        await tx.execute(
          // eslint-disable-next-line cynderblok/no-unsafe-sql -- the kernel sets the tenant settings
          sql`select set_config('app.tenant_id', ${tenantId}, true), set_config('app.reach', ${reach}, true)`,
        );
        if (!tenantFound) {
          const found = await tx.execute(
            sql`select 1 from cynderblok.tenant where id = ${tenantId}`,
            'objects',
          );
          if (found.length === 0) {
            throw new Error(
              `No tenant '${tenantId}'. Set "tenancy": "single" in cynderblok.config.json and run db migrate.`,
            );
          }
          tenantFound = true;
        }
        return fn(tx as TenantTransaction<TRelations>);
      });
    },
    destroy: () => pool.end(),
  };
}

function validateScope(
  scope: TenantScope | SingleTenantScope,
  tenancy: Tenancy,
): { tenantId: string; reach: string } {
  const tenantId = tenancy === 'single' ? (scope?.tenantId ?? SINGLE_TENANT_ID) : scope?.tenantId;
  if (typeof tenantId !== 'string' || tenantId.trim() === '') {
    throw new TypeError('withTenant needs a non-empty tenantId');
  }
  if (tenancy === 'single' && tenantId !== SINGLE_TENANT_ID) {
    throw new TypeError(
      `A single-tenant app has one tenant, '${SINGLE_TENANT_ID}', not '${tenantId}'`,
    );
  }
  const reach = scope.reach ?? [];
  // Principal ids are Postgres int: cynderblok.current_reach() casts the setting to int[].
  const isInt = (id: number) => Number.isInteger(id) && id >= -(2 ** 31) && id < 2 ** 31;
  if (!Array.isArray(reach) || !reach.every(isInt)) {
    throw new TypeError('withTenant needs reach to be a list of integer principal ids');
  }
  // An array literal Postgres reads as int[], e.g. {1,2,3}.
  return { tenantId, reach: `{${reach.join(',')}}` };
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
