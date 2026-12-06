import { sql, type SQL } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkCatalog } from '../src/ops/index.ts';
import { appRoleOf, asOwner, useTestDatabase } from './support.ts';

const database = useTestDatabase();
const owner = (query: SQL) => asOwner(database().ownerUrl, query);

/** A tenant table as tenantTable defines it, made statement by statement so a test can then
 * break one part. */
async function tenantTable(name: string, options: { access?: boolean } = {}) {
  const t = sql.identifier(name);
  await owner(sql`create table ${t} (
    tenant_id text not null default cynderblok.current_tenant_id() references cynderblok.tenant (id),
    id int primary key)`);
  await owner(sql`alter table ${t} enable row level security`);
  await owner(sql`create policy tenant_rows on ${t} using (true) with check (true)`);
  await owner(sql`create policy tenant_isolation on ${t} as restrictive
    using (tenant_id = cynderblok.current_tenant_id()) with check (tenant_id = cynderblok.current_tenant_id())`);
  await owner(
    sql`create unique index ${sql.identifier(`${name}_tenant_id_id_key`)} on ${t} (tenant_id, id)`,
  );
  if (options.access) {
    await owner(sql`alter table ${t} add column access_level int[] not null`);
    await owner(sql`create policy access_level on ${t} as restrictive
      using (access_level && cynderblok.current_reach()) with check (access_level && cynderblok.current_reach())`);
    await owner(
      sql`create index ${sql.identifier(`${name}_access_level_idx`)} on ${t} using gin (access_level)`,
    );
  }
}

/** A shared table as sharedTable defines it. */
async function sharedTable(name: string) {
  const t = sql.identifier(name);
  await owner(sql`create table ${t} (code text primary key)`);
  await owner(sql`alter table ${t} enable row level security`);
  await owner(sql`create policy shared_read on ${t} for select using (true)`);
}
const role = () => appRoleOf(database());
const problemsOf = async (subject: string) => {
  const { ownerUrl, appUrl } = database();
  const report = await checkCatalog({ ownerUrl, appUrl });
  return report.violations.filter((v) => v.subject === subject).map((v) => v.problem);
};

describe('checkCatalog', () => {
  // Read before any test adds a broken table to this file's database.
  let clean: Awaited<ReturnType<typeof checkCatalog>>;
  beforeAll(async () => {
    clean = await checkCatalog(database());
  });

  it('passes the migrated fixture, counting tenant and shared tables', () => {
    expect(clean).toEqual({ violations: [], tenantTables: 3, sharedTables: 1 });
  });

  it('names a table with no tenant_id, RLS or policy', async () => {
    await owner(sql`create table bare (id int)`);
    const problems = await problemsOf('bare');
    expect(problems).toContainEqual(expect.stringMatching(/no tenant_id/));
    expect(problems).toContainEqual(expect.stringMatching(/row-level security off/));
    expect(problems).toContainEqual(expect.stringMatching(/no tenant_isolation policy/));
  });

  it('names a table whose tenant_isolation is permissive', async () => {
    await tenantTable('lax');
    await owner(sql`drop policy tenant_isolation on lax`);
    await owner(
      sql`create policy tenant_isolation on lax using (tenant_id = cynderblok.current_tenant_id())`,
    );
    expect(await problemsOf('lax')).toEqual([expect.stringMatching(/not restrictive/)]);
  });

  it('names a table whose tenant_isolation checks something else', async () => {
    await tenantTable('hollow');
    await owner(sql`drop policy tenant_isolation on hollow`);
    await owner(sql`create policy tenant_isolation on hollow as restrictive using (true)`);
    expect(await problemsOf('hollow')).toEqual([expect.stringMatching(/does not check tenant_id/)]);
  });

  it('names a table with no tenant_id index', async () => {
    await tenantTable('unindexed');
    await owner(sql`drop index unindexed_tenant_id_id_key`);
    expect(await problemsOf('unindexed')).toEqual([
      expect.stringMatching(/no index led by tenant_id/),
    ]);
  });

  it('names a table with access_level but no access_level policy or GIN index', async () => {
    await tenantTable('leaky', { access: true });
    await owner(sql`drop policy access_level on leaky`);
    await owner(sql`drop index leaky_access_level_idx`);
    expect(await problemsOf('leaky')).toEqual([
      expect.stringMatching(/no access_level policy/),
      expect.stringMatching(/no GIN index/),
    ]);
  });

  it('names a table whose access_level policy is permissive', async () => {
    await tenantTable('open_memo', { access: true });
    await owner(sql`drop policy access_level on open_memo`);
    await owner(
      sql`create policy access_level on open_memo using (access_level && cynderblok.current_reach())`,
    );
    expect(await problemsOf('open_memo')).toEqual([expect.stringMatching(/not restrictive/)]);
  });

  it('names a table whose access_level policy checks something else', async () => {
    await tenantTable('blind_memo', { access: true });
    await owner(sql`drop policy access_level on blind_memo`);
    await owner(sql`create policy access_level on blind_memo as restrictive using (true)`);
    expect(await problemsOf('blind_memo')).toEqual([
      expect.stringMatching(/does not check access_level/),
    ]);
  });

  it('accepts a shared table, and names one with a second policy', async () => {
    await sharedTable('currency');
    expect(await problemsOf('currency')).toEqual([]);
    await owner(sql`create policy extra on currency for insert with check (true)`);
    expect(await problemsOf('currency')).toEqual([expect.stringMatching(/other policies/)]);
  });

  it.each([
    ['allows writes', 'wide', sql`for all using (true)`],
    ['is restrictive', 'narrow', sql`as restrictive for select using (true)`],
    ['filters rows', 'partial', sql`for select using (code <> 'x')`],
  ])('names a shared table whose shared_read policy %s', async (_name, table, shape) => {
    await sharedTable(table);
    await owner(sql`drop policy shared_read on ${sql.identifier(table)}`);
    await owner(sql`create policy shared_read on ${sql.identifier(table)} ${shape}`);
    expect(await problemsOf(table)).toEqual([
      expect.stringMatching(/shared_read policy other than/),
    ]);
  });

  it('names a shared table with RLS off', async () => {
    await sharedTable('exposed');
    await owner(sql`alter table exposed disable row level security`);
    expect(await problemsOf('exposed')).toEqual([expect.stringMatching(/row-level security off/)]);
  });

  it('names a materialized view', async () => {
    await owner(sql`create materialized view snapshot as select id from account`);
    expect(await problemsOf('snapshot')).toEqual([expect.stringMatching(/cannot carry RLS/)]);
  });

  it('names a view that reads past RLS', async () => {
    await owner(sql`create view peek as select * from account`);
    expect(await problemsOf('peek')).toEqual([expect.stringMatching(/security_invoker/)]);
    await owner(sql`alter view peek set (security_invoker = true)`);
    expect(await problemsOf('peek')).toEqual([]);
  });

  it('fails when the app role owns a table', async () => {
    await sharedTable('owned');
    await owner(sql`alter table owned owner to ${sql.identifier(role())}`);
    try {
      expect(await problemsOf(role())).toEqual([expect.stringMatching(/owns owned/)]);
    } finally {
      await owner(sql`alter table owned owner to current_user`);
    }
  });

  it.each([
    ['bypass RLS', sql`bypassrls`, sql`nobypassrls`, /bypass RLS/],
    ['is a superuser', sql`superuser`, sql`nosuperuser`, /superuser/],
  ])('fails when the app role can %s', async (_name, grant, revoke, problem) => {
    await owner(sql`alter role ${sql.identifier(role())} ${grant}`);
    try {
      expect(await problemsOf(role())).toEqual([expect.stringMatching(problem)]);
    } finally {
      await owner(sql`alter role ${sql.identifier(role())} ${revoke}`);
    }
  });

  it('names a restrictive policy that binds another role, not the app role', async () => {
    await tenantTable('aimed');
    await owner(sql`drop policy tenant_isolation on aimed`);
    await owner(sql`create policy tenant_isolation on aimed as restrictive to pg_monitor
      using (tenant_id = cynderblok.current_tenant_id()) with check (tenant_id = cynderblok.current_tenant_id())`);
    expect(await problemsOf('aimed')).toEqual([expect.stringMatching(/every command and role/)]);
  });

  it('names a security definer function in public', async () => {
    await owner(sql`create function peek_all() returns bigint language sql security definer
      as 'select count(*) from account'`);
    try {
      expect(await problemsOf('peek_all()')).toEqual([expect.stringMatching(/security definer/)]);
    } finally {
      await owner(sql`drop function peek_all()`);
    }
  });

  it('fails when the app role is a member of another role', async () => {
    await owner(sql`grant pg_read_all_data to ${sql.identifier(role())}`);
    try {
      expect(await problemsOf(role())).toEqual([
        expect.stringMatching(/member of pg_read_all_data/),
      ]);
    } finally {
      await owner(sql`revoke pg_read_all_data from ${sql.identifier(role())}`);
    }
  });

  it('fails when the app role does not exist', async () => {
    const appUrl = new URL(database().appUrl);
    appUrl.username = 'cb_no_such_role';
    const report = await checkCatalog({ ownerUrl: database().ownerUrl, appUrl: appUrl.toString() });
    expect(report.violations).toContainEqual({
      subject: 'cb_no_such_role',
      problem: expect.stringMatching(/does not exist/),
    });
  });
});
