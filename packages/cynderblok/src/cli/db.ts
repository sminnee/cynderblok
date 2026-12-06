/** The `cynderblok` command: argument parsing and output. The work is in `cynderblok/ops`. */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadDatabaseUrl, type Tenancy } from '../db/index.ts';
import {
  checkCatalog,
  generateMigration,
  KERNEL_MIGRATIONS_DIR,
  loadOwnerUrl,
  runMigrations,
  type Hint,
} from '../ops/index.ts';

interface DatabaseConfig {
  /** The app role's URL. */
  url: string;
  /** The owner's URL. */
  ownerUrl: string;
}

export interface Io {
  cwd: string;
  env: NodeJS.ProcessEnv;
  out: (line: string) => void;
  err: (line: string) => void;
}

/** An app's `cynderblok.config.json`. */
export interface AppConfig {
  /** The app's name. Its database and app role are named for it in dev. */
  name: string;
  /** The Drizzle schema file. Default `src/db/schema.ts`. */
  schema?: string;
  /** The migrations directory. Default `migrations`. */
  migrations?: string;
  /** `single` for an app with one tenant, which `db migrate` creates. Default `multi`. */
  tenancy?: Tenancy;
}

const USAGE = `Usage: cynderblok db <command>

Commands:
  db migrate   Run the kernel's migrations, then the app's, as the owner
  db check     Fail when a public table lacks its tenant policy, or the app role can get round RLS
  db generate  Write the next migration from the schema file
      --name <name>        Name the migration
      --hints <json>       Answer the rename-or-create questions of an earlier run
      --allow-data-loss    Write a migration that drops a table or column, or changes a type
      --custom             Write an empty migration to fill in, such as a data backfill
      --check              Write nothing; fail when the schema has changes no migration holds`;

/** Runs the command and returns its exit code: 0 done, 1 failed, 2 bad usage. */
export async function main(argv: string[], io: Io): Promise<number> {
  let parsed;
  try {
    // Strict: a mistyped flag, such as --chek, must not drop the dry run and write a migration.
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        check: { type: 'boolean' },
        name: { type: 'string' },
        hints: { type: 'string' },
        'allow-data-loss': { type: 'boolean' },
        custom: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    return 2;
  }
  const { positionals, values } = parsed;
  const [group, command] = positionals;
  if (values.help || group !== 'db' || !command) {
    (values.help ? io.out : io.err)(USAGE);
    return values.help ? 0 : 2;
  }

  if (!['migrate', 'check', 'generate'].includes(command)) {
    io.err(`Unknown command: db ${command}\n\n${USAGE}`);
    return 2;
  }

  try {
    loadEnvFile(io);
    const app = await readAppConfig(io.cwd);
    if (command === 'generate') {
      return await generate(io, app, {
        name: values.name,
        hints: values.hints === undefined ? undefined : parseHints(values.hints),
        allowDataLoss: values['allow-data-loss'] === true,
        check: values.check === true,
        custom: values.custom === true,
      });
    }
    if (resolve(io.cwd, app.migrations ?? 'migrations') === KERNEL_MIGRATIONS_DIR) {
      // The kernel package has a config only to generate its own migrations.
      throw new Error(`db ${command} runs on an app, not on the kernel package`);
    }
    const config = {
      url: loadDatabaseUrl(io.env, app.name),
      ownerUrl: loadOwnerUrl(io.env, app.name),
    };
    return command === 'migrate' ? await migrate(io, app, config) : await check(io, config);
  } catch (error) {
    // A refused connection or bad credentials: one line, not a stack trace.
    io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

async function migrate(io: Io, app: AppConfig, config: DatabaseConfig): Promise<number> {
  const migrationsDir = resolve(io.cwd, app.migrations ?? 'migrations');
  const report = await runMigrations({
    ownerUrl: config.ownerUrl,
    appUrl: config.url,
    // A new app has no migrations yet: run the kernel's alone.
    migrationsDir: existsSync(migrationsDir) ? migrationsDir : undefined,
    tenancy: app.tenancy,
  });
  for (const name of report.kernel) io.out(`kernel  ${name}`);
  for (const name of report.app) io.out(`app     ${name}`);
  io.out(
    report.kernel.length + report.app.length === 0
      ? 'Database is up to date.'
      : `Applied ${report.kernel.length + report.app.length} migration(s).`,
  );
  return 0;
}

async function check(io: Io, config: DatabaseConfig): Promise<number> {
  const report = await checkCatalog({ ownerUrl: config.ownerUrl, appUrl: config.url });
  if (report.violations.length > 0) {
    for (const v of report.violations) io.err(`${v.subject}: ${v.problem}`);
    io.err(`db check failed: ${report.violations.length} problem(s).`);
    return 1;
  }
  io.out(`db check passed: ${report.tenantTables} tenant table(s), ${report.sharedTables} shared.`);
  return 0;
}

async function generate(
  io: Io,
  app: AppConfig,
  options: {
    name?: string;
    hints?: Hint[];
    allowDataLoss: boolean;
    check: boolean;
    custom: boolean;
  },
): Promise<number> {
  const schema = resolve(io.cwd, app.schema ?? 'src/db/schema.ts');
  const out = resolve(io.cwd, app.migrations ?? 'migrations');
  const result = await generateMigration({ schema, out, ...options });
  switch (result.status) {
    case 'no_changes':
      io.out('The migrations match the schema.');
      return 0;
    case 'written':
      io.out(`Wrote ${relative(io.cwd, result.path)}`);
      return 0;
    case 'pending':
      io.err(`The schema has changes no migration holds. Run cynderblok db generate.`);
      for (const statement of result.statements) io.err(`  ${statement}`);
      return 1;
    case 'missing_hints':
      io.err(
        'drizzle-kit cannot tell whether each item below is a rename or a new entity. Rerun with',
      );
      io.err(
        `--hints '[...]', one hint per item: {"type":"rename","kind":K,"from":[...],"to":[...]}`,
      );
      io.err('or {"type":"create","kind":K,"entity":[...]}.');
      io.err(JSON.stringify(result.unresolved));
      return 1;
    case 'data_loss':
      io.err('This migration would drop data. Rerun with --allow-data-loss if that is meant:');
      for (const statement of result.statements) io.err(`  ${statement}`);
      return 1;
    case 'error':
      io.err(`drizzle-kit generate failed: ${result.message}`);
      return 1;
  }
}

function parseHints(text: string): Hint[] {
  const hints: unknown = JSON.parse(text);
  if (!Array.isArray(hints)) throw new Error('--hints must be a JSON array');
  return hints as Hint[];
}

async function readAppConfig(cwd: string): Promise<AppConfig> {
  const path = join(cwd, 'cynderblok.config.json');
  if (!existsSync(path)) throw new Error(`No cynderblok.config.json in ${cwd}`);
  const config = JSON.parse(await readFile(path, 'utf8')) as AppConfig;
  if (typeof config.name !== 'string' || !config.name) {
    throw new Error(`${path} needs a "name"`);
  }
  if (config.tenancy !== undefined && config.tenancy !== 'single' && config.tenancy !== 'multi') {
    throw new Error(`${path}: "tenancy" must be "single" or "multi"`);
  }
  return config;
}

/** Loads the nearest `.env` above `cwd` into the environment. Set variables win. */
function loadEnvFile(io: Io): void {
  for (let dir = io.cwd; ; dir = dirname(dir)) {
    const candidate = join(dir, '.env');
    if (existsSync(candidate)) {
      if (io.env === process.env) process.loadEnvFile(candidate);
      return;
    }
    if (dirname(dir) === dir) return;
  }
}
