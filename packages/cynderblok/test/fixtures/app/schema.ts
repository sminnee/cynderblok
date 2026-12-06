// The fixture app: a tenant table, a tenant table with access levels, and a shared table.
import { integer, text } from 'drizzle-orm/pg-core';
import {
  accessLevel,
  tenantId,
  sharedTable,
  tenantReference,
  tenantTable,
} from '../../../src/schema/index.ts';

export const account = tenantTable('account', {
  tenantId: tenantId(),
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  name: text('name').notNull(),
});

export const document = tenantTable(
  'document',
  {
    tenantId: tenantId(),
    accessLevel: accessLevel(),
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    title: text('title').notNull(),
    accountId: integer('account_id'),
  },
  (t) => [tenantReference(t, t.accountId, account)],
);

// No id column: the table gets a tenant_id index instead of the (tenant_id, id) key.
export const tag = tenantTable('tag', {
  tenantId: tenantId(),
  label: text('label').primaryKey(),
});

export const country = sharedTable(
  'country',
  { reason: 'ISO countries, the same for every tenant' },
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
  },
);
