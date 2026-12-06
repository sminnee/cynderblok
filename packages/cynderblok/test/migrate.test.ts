import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createTestDatabase,
  KERNEL_MIGRATIONS_DIR,
  MigrationError,
  runMigrations,
  testOwnerUrl,
  type TestDatabase,
} from '../src/ops/index.ts';
import { appRoleOf, asOwner, failure, fixtureDir } from './support.ts';

const made: TestDatabase[] = [];
const fresh = async (migrationsDir?: string) => {
  const db = await createTestDatabase({ ownerUrl: testOwnerUrl(process.env), migrationsDir });
  made.push(db);
  return db;
};
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(made.splice(0).map((db) => db.drop()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A copy of the app fixture's migrations, changed by `edit`, so it never drifts from them. */
const variant = async (edit: (dir: string, names: string[]) => Promise<void>) => {
  const dir = await mkdtemp(join(tmpdir(), 'cb-migrations-'));
  dirs.push(dir);
  await cp(fixtureDir('app'), dir, { recursive: true });
  await edit(dir, (await readdir(dir)).filter((n) => n !== 'meta').sort());
  return dir;
};
/** The app migrations plus one that fails half-way. */
const failing = () =>
  variant(async (dir) => {
    await mkdir(join(dir, '20991231000000_broken'));
    await writeFile(
      join(dir, '20991231000000_broken', 'migration.sql'),
      'create table half_done (id int primary key);\nselect * from no_such_table;\n',
    );
  });
/** The app migrations without the last one. */
const missingLast = () =>
  variant((dir, names) => rm(join(dir, names.at(-1)!), { recursive: true }));

const tables = (ownerUrl: string) =>
  asOwner<{ name: string }>(
    ownerUrl,
    sql`select relname as name from pg_class
        where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`,
  ).then((rows) => rows.map((r) => r.name));

describe('runMigrations', () => {
  it('runs kernel migrations first, then app migrations in name order, each once', async () => {
    const db = await fresh();
    const kernelHistory = await asOwner<{ history: string; name: string }>(
      db.ownerUrl,
      sql`select history, name from cynderblok.migration order by name`,
    );
    expect(kernelHistory).toEqual(
      (await readdir(KERNEL_MIGRATIONS_DIR)).sort().map((name) => ({ history: 'kernel', name })),
    );
    const first = await runMigrations({
      ownerUrl: db.ownerUrl,
      appUrl: db.appUrl,
      migrationsDir: fixtureDir('app'),
    });
    expect(first).toEqual({
      kernel: [],
      app: ['20261206002326_init', '20261206002327_seed_country', '20261206002328_add_tag'],
    });
    const again = await runMigrations({
      ownerUrl: db.ownerUrl,
      appUrl: db.appUrl,
      migrationsDir: fixtureDir('app'),
    });
    expect(again).toEqual({ kernel: [], app: [] });
  });

  it("creates a single-tenant app's tenant before the app's migrations, so they can seed it", async () => {
    const dir = await variant(async (d) => {
      await mkdir(join(d, '20991231000000_seed_account'));
      await writeFile(
        join(d, '20991231000000_seed_account', 'migration.sql'),
        "insert into account (tenant_id, name) values ('default', 'Seeded');\n",
      );
    });
    const db = await fresh();
    await runMigrations({
      ownerUrl: db.ownerUrl,
      appUrl: db.appUrl,
      migrationsDir: dir,
      tenancy: 'single',
    });
    expect(await asOwner(db.ownerUrl, sql`select tenant_id, name from account`)).toEqual([
      { tenant_id: 'default', name: 'Seeded' },
    ]);
  });

  it('stops at a failing migration with its name and the Postgres error, and changes nothing', async () => {
    const db = await fresh();
    const run = runMigrations({
      ownerUrl: db.ownerUrl,
      appUrl: db.appUrl,
      migrationsDir: await failing(),
    });
    await expect(run).rejects.toThrow(MigrationError);
    await expect(run).rejects.toThrow(
      /20991231000000_broken failed: relation "no_such_table" does not exist/,
    );
    expect(await tables(db.ownerUrl)).toEqual([]);
  });

  it('refuses an app URL that names the owner, and leaves the owner alone', async () => {
    const db = await fresh();
    await expect(runMigrations({ ownerUrl: db.ownerUrl, appUrl: db.ownerUrl })).rejects.toThrow(
      /the owner/,
    );
    const owner = await asOwner<{ super: boolean }>(
      db.ownerUrl,
      sql`select rolsuper as super from pg_roles where rolname = current_user`,
    );
    expect(owner).toEqual([{ super: true }]);
  });

  it('refuses a migration whose file changed after it ran, naming it', async () => {
    const dir = await variant(async () => {});
    const db = await fresh(dir);
    const [first] = (await readdir(dir)).filter((n) => n !== 'meta').sort();
    await writeFile(join(dir, first!, 'migration.sql'), '-- edited\n', { flag: 'a' });
    await expect(
      runMigrations({ ownerUrl: db.ownerUrl, appUrl: db.appUrl, migrationsDir: dir }),
    ).rejects.toThrow(new RegExp(`${first} changed after it ran`));
  });

  it('refuses an app URL whose user is an existing privileged role, and leaves it alone', async () => {
    const db = await fresh();
    const name = `${appRoleOf(db)}_admin`;
    await asOwner(db.ownerUrl, sql`create role ${sql.identifier(name)} createrole`);
    try {
      const appUrl = new URL(db.appUrl);
      appUrl.username = name;
      await expect(
        runMigrations({ ownerUrl: db.ownerUrl, appUrl: appUrl.toString() }),
      ).rejects.toThrow(/more rights than an app role/);
      const [row] = await asOwner<{ createrole: boolean }>(
        db.ownerUrl,
        sql`select rolcreaterole as createrole from pg_roles where rolname = ${name}`,
      );
      expect(row).toEqual({ createrole: true });
    } finally {
      await asOwner(db.ownerUrl, sql`drop role ${sql.identifier(name)}`);
    }
  });

  it('refuses a database whose history holds a migration the code does not have', async () => {
    const db = await fresh(fixtureDir('app'));
    await expect(
      runMigrations({
        ownerUrl: db.ownerUrl,
        appUrl: db.appUrl,
        migrationsDir: await missingLast(),
      }),
    ).rejects.toThrow(/holds 20261206002328_add_tag/);
    expect(await tables(db.ownerUrl)).toEqual(['account', 'country', 'document', 'tag']);
  });

  it('leaves the app role able to read and write tenant tables and only read shared ones', async () => {
    const db = await fresh(fixtureDir('app'));
    const rights = await asOwner<{ table: string; select: boolean; insert: boolean }>(
      db.ownerUrl,
      sql`select t as table,
            has_table_privilege(${appRoleOf(db)}, t, 'select') as select,
            has_table_privilege(${appRoleOf(db)}, t, 'insert') as insert
          from unnest(array['account', 'document', 'country']) as t order by t`,
    );
    expect(rights).toEqual([
      { table: 'account', select: true, insert: true },
      { table: 'country', select: true, insert: false },
      { table: 'document', select: true, insert: true },
    ]);
  });

  it("leaves the app role unable to connect to another app's database", async () => {
    const mine = await fresh(fixtureDir('app'));
    const other = await fresh(fixtureDir('app'));
    // Each test database has its own app role, as each app does.
    const intruder = new URL(mine.appUrl);
    intruder.pathname = new URL(other.ownerUrl).pathname;
    const client = new pg.Client({ connectionString: intruder.toString() });
    expect(await failure(client.connect())).toMatch(/permission denied for database/);
  });

  it('applies each migration once when two migrators run at the same time', async () => {
    const db = await fresh();
    const run = () =>
      runMigrations({ ownerUrl: db.ownerUrl, appUrl: db.appUrl, migrationsDir: fixtureDir('app') });
    const [first, second] = await Promise.all([run(), run()]);
    expect([...first.app, ...second.app].sort()).toEqual([
      '20261206002326_init',
      '20261206002327_seed_country',
      '20261206002328_add_tag',
    ]);
  });
});
