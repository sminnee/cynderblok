/**
 * The dev database convention, shared by `cynderblok/db` and `cynderblok/ops`: each worktree has
 * its own database, `<app>_<worktree>`, on the shared Postgres at `localhost:$DB_PORT`, and the
 * app role is named for the app.
 */
export interface DevDatabase {
  /** `localhost:<DB_PORT>`. */
  host: string;
  /** `<app>_<worktree>`. */
  database: string;
  /** The app role: the app's name as an identifier. In dev its password is its name. */
  role: string;
}

/** Reads the dev convention from `DB_PORT` and `WORKTREE`. Throws under `NODE_ENV=production`,
 * where `missing` must be set instead. */
export function devDatabase(env: NodeJS.ProcessEnv, appName: string, missing: string): DevDatabase {
  if (env.NODE_ENV === 'production') throw new Error(`${missing} must be set in production`);
  const { DB_PORT: port, WORKTREE: worktree } = env;
  if (!port || !worktree) throw new Error(`Set ${missing}, or DB_PORT and WORKTREE for dev`);
  const role = toIdentifier(appName);
  return { host: `localhost:${port}`, database: `${role}_${toIdentifier(worktree)}`, role };
}

/** The dev owner URL for `database`: the `postgres` superuser, with `POSTGRES_PASSWORD`. */
export function devOwnerUrl(env: NodeJS.ProcessEnv, host: string, database: string): string {
  if (!env.POSTGRES_PASSWORD) throw new Error('Set POSTGRES_PASSWORD for the dev owner URL');
  return `postgres://postgres:${encodeURIComponent(env.POSTGRES_PASSWORD)}@${host}/${database}`;
}

/** `sales-crm` → `sales_crm`. */
export function toIdentifier(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9_]+/g, '_');
}
