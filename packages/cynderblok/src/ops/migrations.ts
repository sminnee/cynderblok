import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type pg from 'pg';

/** A migration failed, or the history does not match the code. Nothing of the run changed. */
export class MigrationError extends Error {
  /** The migration that failed, when one did. */
  readonly migration: string | undefined;

  constructor(message: string, migration: string | undefined, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MigrationError';
    this.migration = migration;
  }
}

interface MigrationFile {
  name: string;
  path: string;
}

/**
 * The migrations in a directory, in name order. A migration is a `<name>.sql` file (the
 * kernel's), or a `<name>/migration.sql` folder (what `drizzle-kit generate` writes).
 */
export async function readMigrations(dir: string): Promise<MigrationFile[]> {
  const found: MigrationFile[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.sql')) {
      found.push({ name: entry.name, path: join(dir, entry.name) });
    } else if (entry.isDirectory() && existsSync(join(dir, entry.name, 'migration.sql'))) {
      found.push({ name: entry.name, path: join(dir, entry.name, 'migration.sql') });
    }
  }
  return found.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * Applies the pending migrations of one history (`kernel` or `app`) in one transaction, so a
 * failing migration changes nothing. The caller holds the `cynderblok.migrate` lock. Refuses a
 * history that holds a migration the directory does not have (the database is ahead of the code),
 * or one whose file has changed since it ran. Returns the names it applied.
 */
export async function applyHistory(
  client: pg.Client,
  history: 'kernel' | 'app',
  dir: string,
): Promise<string[]> {
  const files = await Promise.all(
    (await readMigrations(dir)).map(async (f) => {
      const text = await readFile(f.path, 'utf8');
      return { ...f, text, checksum: createHash('sha256').update(text).digest('hex') };
    }),
  );
  await client.query('begin');
  try {
    await client.query('create schema if not exists kernel');
    await client.query(`create table if not exists kernel.migration (
      history text not null,
      name text not null,
      checksum text not null,
      applied_at timestamptz not null default now(),
      primary key (history, name)
    )`);
    const applied = new Map(
      (
        await client.query<{ name: string; checksum: string }>(
          'select name, checksum from kernel.migration where history = $1',
          [history],
        )
      ).rows.map((r) => [r.name, r.checksum]),
    );
    const known = new Set(files.map((f) => f.name));
    const unknown = [...applied.keys()].filter((name) => !known.has(name)).sort();
    if (unknown.length > 0) {
      throw new MigrationError(
        `The ${history} history holds ${unknown.join(', ')}, which ${dir} does not have`,
        undefined,
      );
    }
    // A migration edited after it ran would leave this database different from a fresh one.
    const changed = files.filter((f) => applied.has(f.name) && applied.get(f.name) !== f.checksum);
    if (changed.length > 0) {
      const names = changed.map((f) => f.name).join(', ');
      throw new MigrationError(
        `${names} changed after it ran. Restore it, and put the change in a new migration`,
        changed[0]!.name,
      );
    }
    const ran: string[] = [];
    for (const file of files.filter((f) => !applied.has(f.name))) {
      // A file holds several statements, so it goes as one simple query, without parameters.
      try {
        await client.query(file.text);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new MigrationError(`Migration ${file.name} failed: ${reason}`, file.name, {
          cause: error,
        });
      }
      await client.query(
        'insert into kernel.migration (history, name, checksum) values ($1, $2, $3)',
        [history, file.name, file.checksum],
      );
      ran.push(file.name);
    }
    await client.query('commit');
    return ran;
  } catch (error) {
    await client.query('rollback');
    throw error;
  }
}
