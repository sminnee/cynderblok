import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { text } from 'drizzle-orm/pg-core';
import { sharedTable } from '../src/schema/index.ts';
import { asOwner, failure, useTestDatabase } from './support.ts';

// The fixture app's tables, as its generated migration made them.
const database = useTestDatabase();
const owner = <R extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  asOwner<R>(database().ownerUrl, query);

const shape = (table: string) =>
  owner<{
    columns: string[];
    policies: string[];
    indexes: string[];
    rls: boolean;
    forced: boolean;
  }>(sql`
    select
      array(select attname::text from pg_attribute
            where attrelid = c.oid and attnum > 0 and not attisdropped order by attnum) as columns,
      array(select polname::text || case when polpermissive then '' else ' (restrictive)' end
            from pg_policy where polrelid = c.oid order by polname) as policies,
      array(select pg_get_indexdef(indexrelid) from pg_index where indrelid = c.oid
            order by 1) as indexes,
      c.relrowsecurity as rls,
      c.relforcerowsecurity as forced
    from pg_class c where c.oid = ${table}::regclass`).then((rows) => rows[0]!);

describe('tenantTable', () => {
  it('indexes tenant_id when the table has no id column', async () => {
    expect(await shape('tag')).toMatchObject({
      policies: ['tenant_isolation (restrictive)', 'tenant_rows'],
      indexes: [
        'CREATE UNIQUE INDEX tag_pkey ON public.tag USING btree (label)',
        'CREATE INDEX tag_tenant_id_idx ON public.tag USING btree (tenant_id)',
      ].sort(),
      rls: true,
    });
  });

  it('gives the table RLS (not forced), its policies and the (tenant_id, id) key', async () => {
    expect(await shape('account')).toEqual({
      columns: ['tenant_id', 'id', 'name'],
      policies: ['tenant_isolation (restrictive)', 'tenant_rows'],
      indexes: [
        'CREATE UNIQUE INDEX account_pkey ON public.account USING btree (id)',
        'CREATE UNIQUE INDEX account_tenant_id_id_key ON public.account USING btree (tenant_id, id)',
      ],
      rls: true,
      forced: false,
    });
  });

  it('adds the access_level policy and a GIN index for an accessLevel column', async () => {
    expect(await shape('document')).toEqual({
      columns: ['tenant_id', 'access_level', 'id', 'title', 'account_id'],
      policies: ['access_level (restrictive)', 'tenant_isolation (restrictive)', 'tenant_rows'],
      indexes: [
        'CREATE INDEX document_access_level_idx ON public.document USING gin (access_level)',
        'CREATE UNIQUE INDEX document_pkey ON public.document USING btree (id)',
        'CREATE UNIQUE INDEX document_tenant_id_id_key ON public.document USING btree (tenant_id, id)',
      ],
      rls: true,
      forced: false,
    });
  });

  it('refuses an empty access level even where RLS does not apply', async () => {
    // The dev owner is a superuser, so RLS does not stop it: only the check constraint does.
    await owner(sql`insert into cynderblok.tenant (id, name) values ('tenant_m', 'M')`);
    expect(
      await failure(
        owner(
          sql`insert into document (tenant_id, title, access_level) values ('tenant_m', 'x', '{}')`,
        ),
      ),
    ).toMatch(/document_access_level_check/);
  });
});

describe('sharedTable', () => {
  it('refuses an empty reason', () => {
    expect(() => sharedTable('x', { reason: ' ' }, { code: text('code') })).toThrow(/reason/);
  });

  it('gives the table RLS and one read-only policy', async () => {
    expect(await shape('country')).toEqual({
      columns: ['code', 'name'],
      policies: ['shared_read'],
      indexes: ['CREATE UNIQUE INDEX country_pkey ON public.country USING btree (code)'],
      rls: true,
      forced: false,
    });
  });
});

describe('cynderblok.principal', () => {
  it('gives each tenant its everyone principal when it is created', async () => {
    await owner(sql`insert into cynderblok.tenant (id, name) values ('tenant_p', 'P')`);
    expect(
      await owner(sql`select kind, ref from cynderblok.principal where tenant_id = 'tenant_p'`),
    ).toEqual([{ kind: 'everyone', ref: null }]);
  });

  it('gives principals ids unique across tenants', async () => {
    await owner(
      sql`insert into cynderblok.tenant (id, name) values ('tenant_q', 'Q'), ('tenant_r', 'R')`,
    );
    await owner(sql`insert into cynderblok.principal (tenant_id, kind, ref)
                    values ('tenant_q', 'user', 'u1'), ('tenant_r', 'user', 'u1')`);
    const ids = await owner<{ id: number }>(sql`select id from cynderblok.principal`);
    expect(new Set(ids.map((r) => r.id)).size).toBe(ids.length);
  });

  it('refuses a second everyone principal, and one with a ref', async () => {
    await owner(sql`insert into cynderblok.tenant (id, name) values ('tenant_s', 'S')`);
    expect(
      await failure(
        owner(
          sql`insert into cynderblok.principal (tenant_id, kind) values ('tenant_s', 'everyone')`,
        ),
      ),
    ).toMatch(/duplicate key/);
    expect(
      await failure(
        owner(
          sql`insert into cynderblok.principal (tenant_id, kind, ref) values ('tenant_s', 'everyone', 'x')`,
        ),
      ),
    ).toMatch(/check constraint/);
  });
});
