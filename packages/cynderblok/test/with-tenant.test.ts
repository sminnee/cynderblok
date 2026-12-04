import { asc, eq, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTenantDatabase, type TenantDatabase } from '../src/db/index.ts';
import { account, country, document } from './fixtures/app/schema.ts';
import { failure, seedOrganization, useTestDatabase } from './support.ts';

const database = useTestDatabase();
let tenant: TenantDatabase;
let a: Record<string, number>;
let b: Record<string, number>;

beforeAll(async () => {
  const { ownerUrl, appUrl } = database();
  a = await seedOrganization(ownerUrl, 'org_a', ['alice', 'adam']);
  b = await seedOrganization(ownerUrl, 'org_b', ['bob']);
  tenant = createTenantDatabase({ url: appUrl });
  await tenant.withTenant({ orgId: 'org_a' }, (tx) => tx.insert(account).values({ name: 'Acme' }));
  await tenant.withTenant({ orgId: 'org_b' }, (tx) => tx.insert(account).values({ name: 'Bravo' }));
});

afterAll(async () => {
  await tenant?.destroy();
});

const accounts = (orgId: string) =>
  tenant.withTenant({ orgId }, (tx) =>
    tx.select({ name: account.name, orgId: account.orgId }).from(account).orderBy(asc(account.id)),
  );

describe('withTenant: organizations', () => {
  it('sees only the rows of its organization', async () => {
    expect(await accounts('org_a')).toEqual([{ name: 'Acme', orgId: 'org_a' }]);
    expect(await accounts('org_b')).toEqual([{ name: 'Bravo', orgId: 'org_b' }]);
  });

  it('gives an inserted row its organization without naming it', async () => {
    const [row] = await tenant.withTenant({ orgId: 'org_a' }, (tx) =>
      tx.insert(account).values({ name: 'Apex' }).returning({ orgId: account.orgId }),
    );
    expect(row!.orgId).toBe('org_a');
  });

  it("refuses an insert that names another organization's id, and rolls back", async () => {
    expect(
      await failure(
        tenant.withTenant({ orgId: 'org_a' }, async (tx) => {
          await tx.insert(account).values({ name: 'Before' });
          await tx.insert(account).values({ name: 'Sneaky', orgId: 'org_b' });
        }),
      ),
    ).toMatch(/row-level security/);
    expect((await accounts('org_a')).map((r) => r.name)).not.toContain('Before');
    expect((await accounts('org_b')).map((r) => r.name)).not.toContain('Sneaky');
  });

  it('refuses an update that moves a row to another organization', async () => {
    expect(
      await failure(
        tenant.withTenant({ orgId: 'org_a' }, (tx) =>
          tx.update(account).set({ orgId: 'org_b' }).where(eq(account.name, 'Acme')),
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it('commits nothing when fn throws, and the error reaches the caller', async () => {
    const boom = new Error('boom');
    await expect(
      tenant.withTenant({ orgId: 'org_a' }, async (tx) => {
        await tx.insert(account).values({ name: 'Doomed' });
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect((await accounts('org_a')).map((r) => r.name)).not.toContain('Doomed');
  });

  it.each([[''], ['  '], [undefined], [null]])(
    'refuses orgId %j before any query',
    async (orgId) => {
      let ran = false;
      await expect(
        tenant.withTenant({ orgId: orgId as string }, async () => {
          ran = true;
        }),
      ).rejects.toThrow(/orgId/);
      expect(ran).toBe(false);
    },
  );

  it.each([[['1}' as unknown as number]], [[2 ** 31]], [[1.5]]])(
    'refuses reach %j, which is not a list of Postgres ints',
    async (reach) => {
      await expect(tenant.withTenant({ orgId: 'org_a', reach }, async () => {})).rejects.toThrow(
        /reach/,
      );
    },
  );

  it('reads a shared table, and cannot write it', async () => {
    const rows = await tenant.withTenant({ orgId: 'org_a' }, (tx) =>
      tx.select({ code: country.code }).from(country).orderBy(asc(country.code)),
    );
    expect(rows.map((r) => r.code)).toEqual(['AU', 'NZ']);
    expect(
      await failure(
        tenant.withTenant({ orgId: 'org_a' }, (tx) =>
          tx.insert(country).values({ code: 'US', name: 'United States' }),
        ),
      ),
    ).toMatch(/permission denied/);
  });
});

describe('withTenant: access levels', () => {
  beforeAll(async () => {
    await tenant.withTenant({ orgId: 'org_a', reach: [a.alice!, a.everyone!] }, (tx) =>
      tx.insert(document).values([
        { title: 'Alice only', accessLevel: [a.alice!] },
        { title: 'Everyone in A', accessLevel: [a.everyone!] },
      ]),
    );
  });

  const titles = (orgId: string, reach: number[]) =>
    tenant
      .withTenant({ orgId, reach }, (tx) =>
        tx.select({ title: document.title }).from(document).orderBy(asc(document.title)),
      )
      .then((rows) => rows.map((r) => r.title));

  it('sees only rows whose access level overlaps the reach', async () => {
    expect(await titles('org_a', [a.alice!, a.everyone!])).toEqual(['Alice only', 'Everyone in A']);
    expect(await titles('org_a', [a.adam!, a.everyone!])).toEqual(['Everyone in A']);
  });

  it('sees no such row with an empty reach, or with none given', async () => {
    expect(await titles('org_a', [])).toEqual([]);
    const rows = await tenant.withTenant({ orgId: 'org_a' }, (tx) =>
      tx.select({ title: document.title }).from(document),
    );
    expect(rows).toEqual([]);
  });

  it("sees no row of another organization, even with that organization's principals", async () => {
    expect(await titles('org_b', [a.alice!, a.everyone!, b.bob!])).toEqual([]);
  });

  it('refuses an insert whose access level does not overlap the reach', async () => {
    expect(
      await failure(
        tenant.withTenant({ orgId: 'org_a', reach: [a.adam!] }, (tx) =>
          tx.insert(document).values({ title: 'X', accessLevel: [a.alice!] }),
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it('refuses an update that takes a row out of the reach', async () => {
    expect(
      await failure(
        tenant.withTenant({ orgId: 'org_a', reach: [a.alice!] }, (tx) =>
          tx
            .update(document)
            .set({ accessLevel: [a.adam!] })
            .where(eq(document.title, 'Alice only')),
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it('refuses an empty access level, which overlaps no reach', async () => {
    expect(
      await failure(
        tenant.withTenant({ orgId: 'org_a', reach: [a.alice!] }, (tx) =>
          tx.insert(document).values({ title: 'Nobody', accessLevel: [] }),
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it("refuses a reference to another organization's row", async () => {
    const [bravo] = await tenant.withTenant({ orgId: 'org_b' }, (tx) =>
      tx.select({ id: account.id }).from(account).limit(1),
    );
    expect(
      await failure(
        tenant.withTenant({ orgId: 'org_a', reach: [a.alice!] }, (tx) =>
          tx
            .insert(document)
            .values({ title: 'Cross', accessLevel: [a.alice!], accountId: bravo!.id }),
        ),
      ),
    ).toMatch(/foreign key/);
  });
});

describe('withTenant: the app role', () => {
  const attempt = (statement: SQL) =>
    failure(tenant.withTenant({ orgId: 'org_a' }, (tx) => tx.execute(statement)));

  it.each([
    ['create a table', sql`create table intruder (id int)`],
    ['alter a table', sql`alter table account add column extra text`],
    ['drop a table', sql`drop table account`],
    ['turn off RLS', sql`alter table account disable row level security`],
    ['drop a policy', sql`drop policy tenant_isolation on account`],
    ['create a table in kernel', sql`create table kernel.intruder (id int)`],
    ['write an organization', sql`insert into kernel.organization (id, name) values ('x', 'x')`],
    [
      'write a principal',
      sql`insert into kernel.principal (org_id, kind) values ('org_a', 'everyone')`,
    ],
  ])('cannot %s', async (_name, statement) => {
    expect(await attempt(statement)).toMatch(/permission denied|must be owner/);
  });

  it('sees its own organization and principals only', async () => {
    const result = await tenant.withTenant({ orgId: 'org_a' }, async (tx) => ({
      orgs: await tx.execute<{ id: string }>(sql`select id from kernel.organization`),
      principals: await tx.execute<{ org_id: string }>(
        sql`select distinct org_id from kernel.principal`,
      ),
    }));
    expect(result.orgs.rows).toEqual([{ id: 'org_a' }]);
    expect(result.principals.rows).toEqual([{ org_id: 'org_a' }]);
  });
});
