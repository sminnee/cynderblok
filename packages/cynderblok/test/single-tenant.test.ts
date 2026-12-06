import { asc, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTenantDatabase, SINGLE_TENANT_ID, type TenantDatabase } from '../src/db/index.ts';
import { createTestDatabase, runMigrations, testOwnerUrl } from '../src/ops/index.ts';
import { account } from './fixtures/app/schema.ts';
import { asOwner, fixtureDir, useTestDatabase } from './support.ts';

const database = useTestDatabase('app', 'single');
let db: TenantDatabase<never, 'single'>;

beforeAll(() => {
  db = createTenantDatabase({ url: database().appUrl, tenancy: 'single' });
});

afterAll(async () => {
  await db?.destroy();
});

describe('a single-tenant app', () => {
  it('gets its one tenant and its everyone principal from migrate, once', async () => {
    const { ownerUrl, appUrl } = database();
    expect(
      await runMigrations({
        ownerUrl,
        appUrl,
        migrationsDir: fixtureDir('app'),
        tenancy: 'single',
      }),
    ).toEqual({ kernel: [], app: [] });
    expect(await asOwner(ownerUrl, sql`select id from cynderblok.tenant`)).toEqual([
      { id: SINGLE_TENANT_ID },
    ]);
    expect(await asOwner(ownerUrl, sql`select tenant_id, kind from cynderblok.principal`)).toEqual([
      { tenant_id: SINGLE_TENANT_ID, kind: 'everyone' },
    ]);
  });

  it('writes and reads its rows without naming the tenant', async () => {
    await db.withTenant({}, (tx) => tx.insert(account).values({ name: 'Acme' }));
    const rows = await db.withTenant({}, (tx) =>
      tx
        .select({ tenantId: account.tenantId, name: account.name })
        .from(account)
        .orderBy(asc(account.name)),
    );
    expect(rows).toEqual([{ tenantId: SINGLE_TENANT_ID, name: 'Acme' }]);
  });

  it('fails loudly when migrate did not create the tenant', async () => {
    const multi = await createTestDatabase({ ownerUrl: testOwnerUrl(process.env) });
    const lost = createTenantDatabase({ url: multi.appUrl, tenancy: 'single' });
    try {
      await expect(lost.withTenant({}, async () => {})).rejects.toThrow(
        /No tenant 'default'\. Set "tenancy": "single"/,
      );
    } finally {
      await lost.destroy();
      await multi.drop();
    }
  });

  it('refuses any other tenant', async () => {
    const other = { tenantId: 'other' } as unknown as { tenantId: typeof SINGLE_TENANT_ID };
    await expect(db.withTenant(other, async () => {})).rejects.toThrow(
      /one tenant, 'default', not 'other'/,
    );
  });
});
