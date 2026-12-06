import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

export interface AppRole {
  name: string;
  password: string;
}

/** Reads the app role's name and password from its connection URL. */
export function appRoleFromUrl(url: string): AppRole {
  const parsed = new URL(url);
  const name = decodeURIComponent(parsed.username);
  if (!name) throw new Error('DATABASE_URL names no user: the app role is the user it connects as');
  return { name, password: decodeURIComponent(parsed.password) };
}

/**
 * Creates the app role, or resets its password. It can log in, and nothing more. Refuses an
 * existing role with more rights than that, such as another superuser or a role that owns
 * tables: `DATABASE_URL` most likely names the wrong user, and altering it would demote it.
 */
export async function ensureAppRole(db: NodePgDatabase, role: AppRole): Promise<void> {
  const found = await db
    .execute<{ privileged: boolean }>(
      sql`select r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb
                 or exists (select 1 from pg_class c where c.relowner = r.oid) as privileged
          from pg_roles r where r.rolname = ${role.name}`,
    )
    .then((r) => r.rows[0]);
  if (found?.privileged) {
    throw new Error(
      `DATABASE_URL connects as ${role.name}, which has more rights than an app role: it is a superuser, can bypass RLS, create roles or databases, or owns tables. Point DATABASE_URL at a separate user.`,
    );
  }
  const verb = found ? sql`alter role` : sql`create role`;
  // A role password cannot be a bind parameter.
  // eslint-disable-next-line cynderblok/no-unsafe-sql -- the password is quoted by pg's escapeLiteral
  const password = sql.raw(pg.escapeLiteral(role.password));
  await db.execute(
    sql`${verb} ${sql.identifier(role.name)} with login nosuperuser nobypassrls nocreatedb nocreaterole noinherit password ${password}`,
  );
}

/**
 * Grants the app role its rights on the current database. Idempotent; runs after every migrate,
 * so no migration names a role. Tenant tables: read and write. Shared tables, which carry the
 * `shared_read` policy: read only.
 */
export async function grantAppRole(db: NodePgDatabase, roleName: string): Promise<void> {
  // One transaction: the live app never sees a table between its revoke and its grant.
  await db.transaction(async (tx) => {
    const role = sql.identifier(roleName);
    const database = await tx
      .execute<{ name: string }>(sql`select current_database() as name`)
      .then((r) => r.rows[0]!.name);

    await tx.execute(sql`revoke all on database ${sql.identifier(database)} from public`);
    await tx.execute(sql`grant connect on database ${sql.identifier(database)} to ${role}`);
    await tx.execute(sql`grant usage on schema public, cynderblok to ${role}`);
    await tx.execute(sql`grant select on cynderblok.tenant, cynderblok.principal to ${role}`);
    await tx.execute(
      sql`grant execute on function cynderblok.current_tenant_id(), cynderblok.current_reach() to ${role}`,
    );

    const tables = await tx
      .execute<{ name: string; shared: boolean }>(
        sql`select c.relname as name,
              exists (select 1 from pg_policy p
                      where p.polrelid = c.oid and p.polname = 'shared_read') as shared
            from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
            order by c.relname`,
      )
      .then((r) => r.rows);

    for (const table of tables) {
      const id = sql`${sql.identifier('public')}.${sql.identifier(table.name)}`;
      await tx.execute(sql`revoke all on ${id} from ${role}`);
      await tx.execute(
        table.shared
          ? sql`grant select on ${id} to ${role}`
          : sql`grant select, insert, update, delete on ${id} to ${role}`,
      );
    }
    await tx.execute(sql`grant usage, select on all sequences in schema public to ${role}`);
  });
}
