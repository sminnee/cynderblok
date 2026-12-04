import { fileURLToPath } from 'node:url';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll } from 'vitest';
import {
  createTestDatabase,
  testOwnerUrl,
  withOwner,
  type TestDatabase,
} from '../src/ops/index.ts';

export const fixtureDir = (name: string) =>
  fileURLToPath(new URL(`./fixtures/${name}/migrations`, import.meta.url));

/** A fresh database for the calling test file, migrated with the kernel and `app` fixture. */
export function useTestDatabase(app: string | null = 'app'): () => TestDatabase {
  let database: TestDatabase | undefined;
  beforeAll(async () => {
    database = await createTestDatabase({
      ownerUrl: testOwnerUrl(process.env),
      ...(app ? { migrationsDir: fixtureDir(app) } : {}),
    });
  });
  afterAll(async () => {
    await database?.drop();
  });
  return () => {
    if (!database) throw new Error('The test database is not ready');
    return database;
  };
}

/** Runs SQL as the owner, outside any tenant transaction. */
export async function asOwner<R extends Record<string, unknown> = Record<string, unknown>>(
  ownerUrl: string,
  query: SQL,
): Promise<R[]> {
  return withOwner(ownerUrl, async (db) => db.execute<R>(query, 'objects'));
}

/** Seeds an organization and one user principal per name. Returns the principal ids. */
export async function seedOrganization(
  ownerUrl: string,
  orgId: string,
  users: string[],
): Promise<{ everyone: number } & Record<string, number>> {
  return withOwner(ownerUrl, async (db) => {
    await db.execute(sql`insert into kernel.organization (id, name) values (${orgId}, ${orgId})`);
    const ids: Record<string, number> = {};
    for (const user of users) {
      const row = await db.execute<{ id: number }>(sql`
        insert into kernel.principal (org_id, kind, ref) values (${orgId}, 'user', ${user})
        returning id`);
      ids[user] = row.rows[0]!.id;
    }
    const everyone = await db.execute<{ id: number }>(sql`
      select id from kernel.principal where org_id = ${orgId} and kind = 'everyone'`);
    return { ...ids, everyone: everyone.rows[0]!.id };
  });
}

/** The test database's own app role. */
export const appRoleOf = (database: { appUrl: string }) => new URL(database.appUrl).username;

/** The error a failed query reports, as one string. Drizzle wraps the Postgres error as its
 * cause, so a test matches on both. */
export const failure = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'no error',
    (error: Error) => `${error.message} ${(error.cause as Error | undefined)?.message ?? ''}`,
  );
