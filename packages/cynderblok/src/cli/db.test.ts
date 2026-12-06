import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, testOwnerUrl, withOwner, type TestDatabase } from '../ops/index.ts';
import { main } from './db.ts';

let database: TestDatabase;
let appDir: string;

beforeAll(async () => {
  database = await createTestDatabase({ ownerUrl: testOwnerUrl(process.env) });
  // Inside the package, so the app's schema resolves drizzle-orm.
  appDir = await mkdtemp(fileURLToPath(new URL('../../test/tmp-cli-', import.meta.url)));
  await writeFile(join(appDir, 'cynderblok.config.json'), JSON.stringify({ name: 'cli-test' }));
  await mkdir(join(appDir, 'src', 'db'), { recursive: true });
  await writeFile(
    join(appDir, 'src', 'db', 'schema.ts'),
    [
      "import { tenantId, tenantTable } from '../../../../src/schema/index.ts';",
      "import { integer, text } from 'drizzle-orm/pg-core';",
      "export const note = tenantTable('note', {",
      '  tenantId: tenantId(),',
      "  id: integer('id').primaryKey(),",
      "  body: text('body'),",
      '});',
    ].join('\n'),
  );
});

afterAll(async () => {
  await database?.drop();
  if (appDir) await rm(appDir, { recursive: true, force: true });
});

const run = async (...argv: string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const env = { DATABASE_URL: database.appUrl, DATABASE_OWNER_URL: database.ownerUrl };
  const code = await main(argv, {
    cwd: appDir,
    env,
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

const writeConfig = (config: object) =>
  writeFile(join(appDir, 'cynderblok.config.json'), JSON.stringify(config));
const tenants = () =>
  withOwner(database.ownerUrl, (db) =>
    db.execute<{ id: string }>(sql`select id from cynderblok.tenant`, 'objects'),
  );
const schemaFile = () => join(appDir, 'src', 'db', 'schema.ts');
const editSchema = async (from: string, to: string) =>
  writeFile(schemaFile(), (await readFile(schemaFile(), 'utf8')).replace(from, to));

// These run in order, as an app's life does: each test starts from the app the one before left.
describe('cynderblok db', () => {
  it('migrates a new app with no migrations yet: the kernel alone, and no tenant', async () => {
    expect(await run('db', 'migrate')).toMatchObject({
      code: 0,
      out: /^kernel {2}\d{14}_functions\n/,
    });
    expect(await tenants()).toEqual([]);
  });

  it('generates a migration, migrates it, and checks the catalog', async () => {
    expect((await run('db', 'generate', '--check')).code).toBe(1);
    expect(await run('db', 'generate', '--name', 'note')).toMatchObject({
      code: 0,
      out: expect.stringMatching(/^Wrote migrations\/\d+_note\/migration\.sql$/),
    });
    expect(await run('db', 'generate', '--check')).toEqual({
      code: 0,
      out: 'The migrations match the schema.',
      err: '',
    });
    expect(await run('db', 'migrate')).toMatchObject({
      code: 0,
      out: expect.stringMatching(/^app {5}\d+_note\nApplied 1 migration\(s\)\.$/),
    });
    expect(await run('db', 'check')).toMatchObject({
      code: 0,
      out: 'db check passed: 1 tenant table(s), 0 shared.',
    });

    await withOwner(database.ownerUrl, (db) => db.execute(sql`create table loose (id int)`));
    const failed = await run('db', 'check');
    expect(failed.code).toBe(1);
    expect(failed.err).toMatch(/^loose: has no tenant_id column/m);
    await withOwner(database.ownerUrl, (db) => db.execute(sql`drop table loose`));
  });

  it('asks rename-or-create, then renames when given --hints', async () => {
    await editSchema("body: text('body')", "text: text('text')");
    const asked = await run('db', 'generate');
    expect(asked.code).toBe(1);
    const unresolved = JSON.parse(asked.err.split('\n').at(-1)!);
    expect(unresolved).toEqual([
      { type: 'rename_or_create', kind: 'column', entity: ['public', 'note', 'text'] },
    ]);
    const hints = [
      {
        type: 'rename',
        kind: 'column',
        from: ['public', 'note', 'body'],
        to: ['public', 'note', 'text'],
      },
    ];
    expect(
      await run('db', 'generate', '--name', 'rename_body', '--hints', JSON.stringify(hints)),
    ).toMatchObject({ code: 0, out: expect.stringMatching(/_rename_body\/migration\.sql$/) });
  });

  it('refuses to drop a column without --allow-data-loss', async () => {
    await editSchema("text: text('text'),", '');
    expect(await run('db', 'generate')).toMatchObject({
      code: 1,
      err: expect.stringMatching(/would drop data[\s\S]*drop_column note\.text/),
    });
    expect((await run('db', 'generate', '--allow-data-loss')).code).toBe(0);
  });

  it('creates the one tenant when the config says single-tenant', async () => {
    await writeConfig({ name: 'cli-test', tenancy: 'single' });
    expect((await run('db', 'migrate')).code).toBe(0);
    expect(await tenants()).toEqual([{ id: 'default' }]);
  });

  it('refuses a tenancy other than single or multi', async () => {
    await writeConfig({ name: 'cli-test', tenancy: 'singel' });
    expect(await run('db', 'migrate')).toMatchObject({
      code: 1,
      err: expect.stringMatching(/"tenancy" must be "single" or "multi"/),
    });
  });

  it.each([[['db', 'nope']], [['db', 'generate', '--chek']], [['db', 'generate', '--name']]])(
    'exits 2 on bad usage: %j',
    async (argv) => {
      expect((await run(...argv)).code).toBe(2);
    },
  );
});
