/**
 * Owner-side operations: migrate, check, generate, and test databases. Scripts, tests and the
 * `cynderblok` command use this entry; app source never does (the `app` lint config bans it).
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { SINGLE_TENANT_ID, type Tenancy } from '../db/index.ts';
import { devDatabase, devOwnerUrl } from '../dev-database.ts';
import { appRoleFromUrl, ensureAppRole, grantAppRole } from './app-role.ts';
import { checkCatalog as readCatalog, type CatalogReport } from './catalog.ts';
import { applyHistory } from './migrations.ts';

export type { CatalogReport, Violation } from './catalog.ts';
export { MigrationError } from './migrations.ts';
export {
  generateMigration,
  type GenerateOptions,
  type GenerateResult,
  type Hint,
} from './generate.ts';

/** The kernel's own migrations, shipped in the package. */
export const KERNEL_MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));

export interface MigrateOptions {
  /** Connects as the owner role, which runs the migrations. */
  ownerUrl: string;
  /** The app role's URL. Its user and password become the app role. */
  appUrl: string;
  /** The app's migrations, as `drizzle-kit generate` writes them. Omit to run the kernel's
   * alone. */
  migrationsDir?: string;
  /** `single` creates the app's one tenant, `SINGLE_TENANT_ID`, when it is missing. Default
   * `multi`. */
  tenancy?: Tenancy;
}

export interface MigrateReport {
  /** The kernel migrations this run applied. They run first. */
  kernel: string[];
  /** The app migrations this run applied. */
  app: string[];
}

/**
 * Brings a database to the latest kernel and app migrations, then ensures the app role and its
 * grants. Creates the database when it is missing. Kernel migrations run first. Each history
 * (kernel, app) runs in one transaction, so a failing migration changes nothing.
 */
export async function runMigrations(options: MigrateOptions): Promise<MigrateReport> {
  await ensureDatabase(options.ownerUrl);
  const role = appRoleFromUrl(options.appUrl);
  // One connection for the whole run, holding a lock: two migrators at once (two deploys, two CI
  // jobs) wait for each other rather than race on the role, the history or the grants.
  const client = new pg.Client({ connectionString: options.ownerUrl });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock(hashtext('cynderblok.migrate'))");
    const db = drizzle({ client });
    const owner = await db
      .execute<{ name: string }>(sql`select current_user as name`)
      .then((r) => r.rows[0]!.name);
    if (role.name === owner) {
      // ensureAppRole would strip the owner of its own rights.
      throw new Error(
        `DATABASE_URL connects as ${owner}, the owner. The app role must be a separate user.`,
      );
    }
    await ensureAppRole(db, role);
    const kernel = await applyHistory(client, 'kernel', KERNEL_MIGRATIONS_DIR);
    if (options.tenancy === 'single') {
      // Before the app's migrations, so a seed or backfill can write the tenant's rows. The
      // trigger on cynderblok.tenant adds its everyone principal.
      await db.execute(sql`insert into cynderblok.tenant (id, name)
        values (${SINGLE_TENANT_ID}, 'Default') on conflict (id) do nothing`);
    }
    const app = options.migrationsDir
      ? await applyHistory(client, 'app', options.migrationsDir)
      : [];
    await grantAppRole(db, role.name);
    return { kernel, app };
  } finally {
    // Closing the session releases the lock.
    await client.end();
  }
}

/** Reads the catalog and reports each rule a `public` table or the app role breaks. */
export async function checkCatalog(options: {
  ownerUrl: string;
  appUrl: string;
}): Promise<CatalogReport> {
  const { name } = appRoleFromUrl(options.appUrl);
  return withOwner(options.ownerUrl, (db) => readCatalog(db, name));
}

export interface TestDatabase {
  ownerUrl: string;
  appUrl: string;
  /** Drops the database. */
  drop(): Promise<void>;
}

/**
 * Creates a fresh `cb_test_<random>` database beside the one `ownerUrl` names, and migrates it
 * with the kernel and, when given, an app's migrations. Each test file gets its own.
 */
export async function createTestDatabase(options: {
  ownerUrl: string;
  migrationsDir?: string;
  tenancy?: Tenancy;
}): Promise<TestDatabase> {
  // Each database gets its own app role too, so a test that changes the role touches no other
  // file's database. Role names are cluster-wide.
  const name = `cb_test_${randomBytes(6).toString('hex')}`;
  const ownerUrl = withDatabase(options.ownerUrl, name);
  const appUrl = withCredentials(ownerUrl, name, name);
  const drop = () =>
    withOwner(withDatabase(options.ownerUrl, 'postgres'), async (db) => {
      await db.execute(sql`drop database if exists ${sql.identifier(name)} with (force)`);
      await db.execute(sql`drop role if exists ${sql.identifier(name)}`);
    });
  try {
    await runMigrations({
      ownerUrl,
      appUrl,
      migrationsDir: options.migrationsDir,
      tenancy: options.tenancy,
    });
  } catch (error) {
    await drop();
    throw error;
  }
  return { ownerUrl, appUrl, drop };
}

/**
 * The owner role's connection URL: `DATABASE_OWNER_URL`, or in dev the `postgres` superuser on
 * this worktree's database. Under `NODE_ENV=production`, `DATABASE_OWNER_URL` must be set.
 */
export function loadOwnerUrl(env: NodeJS.ProcessEnv, appName: string): string {
  if (env.DATABASE_OWNER_URL) return env.DATABASE_OWNER_URL;
  const { host, database } = devDatabase(env, appName, 'DATABASE_OWNER_URL');
  return devOwnerUrl(env, host, database);
}

/** The owner URL tests start from: `DATABASE_OWNER_URL`, or the dev `postgres` database. */
export function testOwnerUrl(env: NodeJS.ProcessEnv): string {
  if (env.DATABASE_OWNER_URL) return env.DATABASE_OWNER_URL;
  if (!env.DB_PORT)
    throw new Error('Tests need DATABASE_OWNER_URL, or DB_PORT and POSTGRES_PASSWORD');
  return devOwnerUrl(env, `localhost:${env.DB_PORT}`, 'postgres');
}

/** Runs `fn` with a Drizzle handle that connects as the owner, then closes it. */
export async function withOwner<T>(
  ownerUrl: string,
  fn: (db: NodePgDatabase) => Promise<T>,
): Promise<T> {
  const pool = new pg.Pool({ connectionString: ownerUrl, max: 2 });
  try {
    return await fn(drizzle({ client: pool }));
  } finally {
    await pool.end();
  }
}

async function ensureDatabase(ownerUrl: string): Promise<void> {
  const name = new URL(ownerUrl).pathname.slice(1);
  if (!name) throw new Error('DATABASE_OWNER_URL names no database');
  await withOwner(withDatabase(ownerUrl, 'postgres'), async (db) => {
    const found = await db.execute<{ found: number }>(
      sql`select 1 as found from pg_database where datname = ${name}`,
    );
    if (found.rows.length > 0) return;
    try {
      await db.execute(sql`create database ${sql.identifier(name)}`);
    } catch (error) {
      // Another migrator created it first.
      if ((error as { cause?: { code?: string } }).cause?.code !== '42P04') throw error;
    }
  });
}

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

function withCredentials(url: string, user: string, password: string): string {
  const parsed = new URL(url);
  parsed.username = user;
  parsed.password = password;
  return parsed.toString();
}
