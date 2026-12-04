import { generate, type Hint, type MissingHint } from 'drizzle-kit/cli';

export type { Hint, MissingHint };

export interface GenerateOptions {
  /** The app's Drizzle schema file. */
  schema: string;
  /** The migrations directory. */
  out: string;
  /** A name for the migration, such as `add_lead_source`. */
  name?: string;
  /** Answers to the rename-or-create questions of an earlier run. */
  hints?: Hint[];
  /** Write a migration that drops a table or a column, or changes a column's type. */
  allowDataLoss?: boolean;
  /** Write nothing: report whether the schema has changes no migration holds. */
  check?: boolean;
  /** Write an empty migration to fill in by hand, such as a data backfill. */
  custom?: boolean;
}

export type GenerateResult =
  /** The schema matches the latest migration. */
  | { status: 'no_changes' }
  /** A new migration was written. */
  | { status: 'written'; path: string; statements: string[] }
  /** With `check`: the schema has changes that no migration holds yet. */
  | { status: 'pending'; statements: string[] }
  /** The diff is ambiguous: rerun with one hint per item. */
  | { status: 'missing_hints'; unresolved: MissingHint[] }
  /** The migration would drop data. Rerun with `allowDataLoss` if that is meant. */
  | { status: 'data_loss'; statements: string[] }
  | { status: 'error'; message: string };

/** One change in drizzle-kit's plan. Only the fields this module reads. */
interface PlannedStatement {
  type: string;
  table?: { name?: string; table?: string } | string;
  column?: { table?: string; name?: string };
  diff?: {
    table?: string;
    name?: string;
    type?: { from: string; to: string };
    dimensions?: unknown;
    typeSchema?: unknown;
  };
  name?: string;
}

/** Statements that destroy stored data. `recreate_column` drops a column and adds it again, such
 * as when a column becomes generated. A rename is not among them. */
const DATA_LOSS = [
  'drop_table',
  'drop_column',
  'drop_schema',
  'recreate_column',
  'drop_enum',
  'recreate_enum',
];

/** A change that destroys stored data, or may: a column whose type, array dimensions or type
 * schema changes is rewritten, and its values cast or lost. */
function losesData(s: PlannedStatement): boolean {
  if (DATA_LOSS.includes(s.type)) return true;
  if (s.type !== 'alter_column' || !s.diff) return false;
  return (
    s.diff.type !== undefined || s.diff.dimensions !== undefined || s.diff.typeSchema !== undefined
  );
}

/** One line of the plan for a person to read, such as `drop_column document.title`. */
function describe(s: PlannedStatement): string {
  if (s.column) return `${s.type} ${s.column.table}.${s.column.name}`;
  if (s.diff?.type)
    return `${s.type} ${s.diff.table}.${s.diff.name}: type ${s.diff.type.from} to ${s.diff.type.to}`;
  if (s.diff) return `${s.type} ${s.diff.table}.${s.diff.name}`;
  const table = typeof s.table === 'string' ? s.table : (s.table?.name ?? s.table?.table);
  return [s.type, table ?? s.name].filter(Boolean).join(' ');
}

/**
 * Writes the next SQL migration for the changes between the schema and the latest migration, with
 * `drizzle-kit generate`. A diff that drizzle-kit cannot settle alone, such as a rename, comes back
 * as `missing_hints`. A migration that would drop data comes back as `data_loss` unless
 * `allowDataLoss` is set: `generate` never sees the database, so it cannot know a column is empty.
 */
export async function generateMigration(options: GenerateOptions): Promise<GenerateResult> {
  const base = {
    dialect: 'postgresql' as const,
    schema: options.schema,
    out: options.out,
    ...(options.hints ? { hints: options.hints } : {}),
  };
  if (options.custom && options.check) {
    return {
      status: 'error',
      message: 'check writes nothing, so it cannot write a custom migration',
    };
  }
  if (options.custom) {
    const written = await generate({
      ...base,
      custom: true,
      ...(options.name ? { name: options.name } : {}),
    });
    return written.status === 'ok' && 'migration_path' in written
      ? { status: 'written', path: written.migration_path, statements: [] }
      : { status: 'error', message: JSON.stringify(written) };
  }
  const plan = await generate({ ...base, explain: true });
  if (plan.status === 'no_changes') return { status: 'no_changes' };
  if (plan.status === 'missing_hints')
    return { status: 'missing_hints', unresolved: [...plan.unresolved] };
  if (plan.status === 'error') return { status: 'error', message: JSON.stringify(plan.error) };
  const planned = (plan as { statements?: PlannedStatement[] }).statements ?? [];
  const statements = planned.map(describe);
  if (options.check) return { status: 'pending', statements };
  if (!options.allowDataLoss && planned.some(losesData)) {
    return { status: 'data_loss', statements: planned.filter(losesData).map(describe) };
  }

  const written = await generate({ ...base, ...(options.name ? { name: options.name } : {}) });
  if (written.status === 'ok' && 'migration_path' in written) {
    return { status: 'written', path: written.migration_path, statements };
  }
  if (written.status === 'error')
    return { status: 'error', message: JSON.stringify(written.error) };
  return { status: 'error', message: `drizzle-kit generate returned ${written.status}` };
}
