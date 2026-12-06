import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

/** One rule an app table, or the app role, breaks. */
export interface Violation {
  /** The table, or the role, that breaks the rule. */
  subject: string;
  /** What is missing or wrong. */
  problem: string;
}

export interface CatalogReport {
  violations: Violation[];
  tenantTables: number;
  sharedTables: number;
}

interface TableFacts {
  name: string;
  kind: string;
  shared: boolean;
  shared_ok: boolean;
  has_tenant_id: boolean;
  has_access_level: boolean;
  rls: boolean;
  isolation_restrictive: boolean | null;
  isolation_expr_ok: boolean;
  access_restrictive: boolean | null;
  access_expr_ok: boolean;
  tenant_index: boolean;
  access_gin: boolean;
  security_invoker: boolean;
}

/**
 * Reads the Postgres catalog of the connected database and reports each `public` table that is
 * neither a shared table nor a full tenant table, and an app role that could get round RLS.
 */
export async function checkCatalog(db: NodePgDatabase, appRole: string): Promise<CatalogReport> {
  const tables = await db
    .execute<TableFacts>(
      sql`
    select
      c.relname as name,
      c.relkind as kind,
      exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'shared_read')
        as shared,
      -- A shared table carries one policy: shared_read, permissive, for select, using (true).
      (select count(*) = 1 and bool_and(p.polname = 'shared_read' and p.polpermissive
                                        and p.polcmd = 'r'
                                        and p.polroles = '{0}'
                                        and pg_get_expr(p.polqual, p.polrelid) = 'true')
       from pg_policy p where p.polrelid = c.oid) as shared_ok,
      exists (select 1 from pg_attribute a
              where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped) as has_tenant_id,
      exists (select 1 from pg_attribute a
              where a.attrelid = c.oid and a.attname = 'access_level' and not a.attisdropped)
        as has_access_level,
      c.relrowsecurity as rls,
      (select not p.polpermissive from pg_policy p
       where p.polrelid = c.oid and p.polname = 'tenant_isolation') as isolation_restrictive,
      exists (select 1 from pg_policy p
              where p.polrelid = c.oid and p.polname = 'tenant_isolation' and p.polcmd = '*'
                and p.polroles = '{0}'
                and pg_get_expr(p.polqual, p.polrelid) = '(tenant_id = cynderblok.current_tenant_id())'
                and pg_get_expr(p.polwithcheck, p.polrelid) = '(tenant_id = cynderblok.current_tenant_id())')
        as isolation_expr_ok,
      (select not p.polpermissive from pg_policy p
       where p.polrelid = c.oid and p.polname = 'access_level') as access_restrictive,
      exists (select 1 from pg_policy p
              where p.polrelid = c.oid and p.polname = 'access_level' and p.polcmd = '*'
                and p.polroles = '{0}'
                and pg_get_expr(p.polqual, p.polrelid) = '(access_level && cynderblok.current_reach())'
                and pg_get_expr(p.polwithcheck, p.polrelid) = '(access_level && cynderblok.current_reach())')
        as access_expr_ok,
      exists (select 1 from pg_index i
              join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
              where i.indrelid = c.oid and a.attname = 'tenant_id') as tenant_index,
      exists (select 1 from pg_index i
              join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
              join pg_class ic on ic.oid = i.indexrelid
              join pg_am am on am.oid = ic.relam
              where i.indrelid = c.oid and a.attname = 'access_level' and am.amname = 'gin')
        as access_gin,
      coalesce('security_invoker=true' = any (c.reloptions)
               or 'security_invoker=on' = any (c.reloptions), false) as security_invoker
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
    order by c.relname`,
    )
    .then((r) => r.rows);

  const violations: Violation[] = [];
  let tenantTables = 0;
  let sharedTables = 0;

  for (const t of tables) {
    if (t.shared) {
      const problems = sharedProblems(t);
      if (problems.length === 0) sharedTables++;
      for (const problem of problems) violations.push({ subject: t.name, problem });
      continue;
    }
    const problems = tableProblems(t);
    if (problems.length === 0) {
      if (t.kind !== 'v') tenantTables++;
      continue;
    }
    for (const problem of problems) violations.push({ subject: t.name, problem });
  }

  violations.push(...(await functionProblems(db)));
  violations.push(...(await roleProblems(db, appRole)));
  return { violations, tenantTables, sharedTables };
}

function sharedProblems(t: TableFacts): string[] {
  const problems: string[] = [];
  if (!t.rls) problems.push('is shared but has row-level security off; define it with sharedTable');
  if (!t.shared_ok)
    problems.push(
      'is shared but has other policies, or a shared_read policy other than permissive select using (true)',
    );
  return problems;
}

function tableProblems(t: TableFacts): string[] {
  if (t.kind === 'v') {
    return t.security_invoker
      ? []
      : ['is a view without security_invoker, so it reads past RLS; set security_invoker = true'];
  }
  if (t.kind !== 'r' && t.kind !== 'p') {
    return ['cannot carry RLS; make it a table or drop it'];
  }
  const problems: string[] = [];
  const fix = 'define it with tenantTable, or sharedTable for a lookup table';
  if (!t.has_tenant_id) problems.push(`has no tenant_id column; ${fix}`);
  if (!t.rls) problems.push(`has row-level security off; ${fix}`);
  if (t.isolation_restrictive === null) problems.push(`has no tenant_isolation policy; ${fix}`);
  else if (!t.isolation_restrictive)
    problems.push('has a tenant_isolation policy that is not restrictive');
  else if (!t.isolation_expr_ok)
    problems.push(
      'has a tenant_isolation policy that does not check tenant_id = cynderblok.current_tenant_id() for every command and role',
    );
  if (t.has_tenant_id && !t.tenant_index) problems.push('has no index led by tenant_id');
  if (t.has_access_level) {
    if (t.access_restrictive === null) problems.push('has access_level but no access_level policy');
    else if (!t.access_restrictive)
      problems.push('has an access_level policy that is not restrictive');
    else if (!t.access_expr_ok)
      problems.push(
        'has an access_level policy that does not check access_level && cynderblok.current_reach() for every command and role',
      );
    if (!t.access_gin) problems.push('has access_level but no GIN index on it');
  }
  return problems;
}

/** A security-definer function in `public` runs as its owner, so it reads and writes past RLS,
 * as a view without security_invoker does. */
async function functionProblems(db: NodePgDatabase): Promise<Violation[]> {
  const functions = await db
    .execute<{ name: string }>(
      sql`select p.oid::regprocedure::text as name from pg_proc p
          where p.pronamespace = 'public'::regnamespace and p.prosecdef order by 1`,
    )
    .then((r) => r.rows);
  return functions.map((f) => ({
    subject: f.name,
    problem: 'is a security definer function, so it runs past RLS; make it security invoker',
  }));
}

async function roleProblems(db: NodePgDatabase, appRole: string): Promise<Violation[]> {
  const role = await db
    .execute<{ super: boolean; bypass: boolean; owned: string[]; member_of: string[] }>(
      sql`
    select r.rolsuper as super, r.rolbypassrls as bypass,
      array(select c.oid::regclass::text from pg_class c
            where c.relowner = r.oid and c.relkind in ('r', 'p', 'v', 'm', 'f')
            order by 1) as owned,
      array(select m.roleid::regrole::text from pg_auth_members m where m.member = r.oid
            order by 1) as member_of
    from pg_roles r where r.rolname = ${appRole}`,
    )
    .then((r) => r.rows[0]);
  if (!role)
    return [{ subject: appRole, problem: 'app role does not exist; run cynderblok db migrate' }];
  const problems: Violation[] = [];
  if (role.super) problems.push({ subject: appRole, problem: 'app role is a superuser' });
  if (role.bypass) problems.push({ subject: appRole, problem: 'app role can bypass RLS' });
  for (const granted of role.member_of) {
    // With SET, a member can become the granted role, and so get round everything it can.
    problems.push({ subject: appRole, problem: `app role is a member of ${granted}` });
  }
  for (const table of role.owned) {
    problems.push({
      subject: appRole,
      problem: `app role owns ${table}, so RLS does not bind it there`,
    });
  }
  return problems;
}
