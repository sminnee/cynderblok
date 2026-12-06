import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateMigration } from '../src/ops/index.ts';

const fixture = fileURLToPath(new URL('./fixtures/app', import.meta.url));
let dir: string;

// A copy of the fixture app inside the package, so its schema resolves drizzle-orm.
beforeEach(async () => {
  dir = await mkdtemp(fileURLToPath(new URL('./tmp-', import.meta.url)));
  await cp(join(fixture, 'migrations'), join(dir, 'migrations'), { recursive: true });
  const schema = await readFile(join(fixture, 'schema.ts'), 'utf8');
  await writeFile(join(dir, 'schema.ts'), schema.replace('../../../src/', '../../src/'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const editSchema = async (from: string, to: string) => {
  const path = join(dir, 'schema.ts');
  const text = await readFile(path, 'utf8');
  if (!text.includes(from)) throw new Error(`schema has no ${from}`);
  await writeFile(path, text.replace(from, to));
};
const run = (options: Partial<Parameters<typeof generateMigration>[0]> = {}) =>
  generateMigration({ schema: join(dir, 'schema.ts'), out: join(dir, 'migrations'), ...options });
const migration = (path: string) => readFile(path, 'utf8');

describe('generateMigration', () => {
  it('reports no changes when the migrations match the schema', async () => {
    expect(await run()).toEqual({ status: 'no_changes' });
    expect(await run({ check: true })).toEqual({ status: 'no_changes' });
  });

  it('reports, with check, a change that no migration holds, and writes nothing', async () => {
    await editSchema(
      "name: text('name').notNull(),\n});",
      "name: text('name').notNull(),\n  note: text('note'),\n});",
    );
    expect(await run({ check: true })).toEqual({
      status: 'pending',
      statements: ['add_column account.note'],
    });
    expect(await readdir(join(dir, 'migrations'))).toEqual(
      await readdir(join(fixture, 'migrations')),
    );
  });

  it('asks whether a changed column name is a rename, and renames it when told', async () => {
    await editSchema("title: text('title')", "heading: text('heading')");
    expect(await run()).toEqual({
      status: 'missing_hints',
      unresolved: [
        { type: 'rename_or_create', kind: 'column', entity: ['public', 'document', 'heading'] },
      ],
    });
    const result = await run({
      name: 'rename_title',
      hints: [
        {
          type: 'rename',
          kind: 'column',
          from: ['public', 'document', 'title'],
          to: ['public', 'document', 'heading'],
        },
      ],
    });
    expect(result.status).toBe('written');
    if (result.status !== 'written') return;
    expect(result.path).toMatch(/_rename_title\/migration\.sql$/);
    expect(await migration(result.path)).toBe(
      'ALTER TABLE "document" RENAME COLUMN "title" TO "heading";',
    );
  });

  it('refuses a migration that drops a column until data loss is allowed', async () => {
    await editSchema("title: text('title')", "heading: text('heading')");
    const create = [
      {
        type: 'create' as const,
        kind: 'column' as const,
        entity: ['public', 'document', 'heading'] as const,
      },
    ];
    expect(await run({ hints: create })).toEqual({
      status: 'data_loss',
      statements: ['drop_column document.title'],
    });
    const result = await run({ hints: create, allowDataLoss: true });
    expect(result.status).toBe('written');
    if (result.status !== 'written') return;
    expect(await migration(result.path)).toMatch(/DROP COLUMN "title"/);
  });

  it.each([
    [
      'drops a table',
      'export const country = sharedTable(',
      'const country = sharedTable(',
      'drop_table country',
    ],
    [
      'changes a column type',
      "name: text('name').notNull(),\n});",
      "name: integer('name').notNull(),\n});",
      'alter_column account.name: type text to integer',
    ],
    [
      'makes a column an array',
      "title: text('title').notNull()",
      "title: text('title').array().notNull()",
      'alter_column document.title',
    ],
  ])('refuses a migration that %s until data loss is allowed', async (_name, from, to, planned) => {
    await editSchema(from, to);
    expect(await run()).toEqual({ status: 'data_loss', statements: [planned] });
    expect((await run({ allowDataLoss: true })).status).toBe('written');
  });

  it('writes an empty migration to fill in by hand', async () => {
    const result = await run({ custom: true, name: 'backfill' });
    expect(result.status).toBe('written');
    if (result.status !== 'written') return;
    expect(result.path).toMatch(/_backfill\/migration\.sql$/);
    expect(await migration(result.path)).toMatch(/^-- Custom SQL migration file/);
  });

  it('refuses check together with custom, and writes nothing', async () => {
    const before = await readdir(join(dir, 'migrations'));
    expect(await run({ custom: true, check: true })).toMatchObject({ status: 'error' });
    expect(await readdir(join(dir, 'migrations'))).toEqual(before);
  });
});
