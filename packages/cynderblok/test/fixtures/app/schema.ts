// The fixture app: a tenant table, a tenant table with access levels, and a shared table.
import { integer, text } from 'drizzle-orm/pg-core';
import {
  accessLevel,
  orgId,
  sharedTable,
  tenantReference,
  tenantTable,
} from '../../../src/schema/index.ts';

export const account = tenantTable('account', {
  orgId: orgId(),
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  name: text('name').notNull(),
});

export const document = tenantTable(
  'document',
  {
    orgId: orgId(),
    accessLevel: accessLevel(),
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    title: text('title').notNull(),
    accountId: integer('account_id'),
  },
  (t) => [tenantReference(t, t.accountId, account)],
);

// No id column: the table gets an org_id index instead of the (org_id, id) key.
export const tag = tenantTable('tag', {
  orgId: orgId(),
  label: text('label').primaryKey(),
});

export const country = sharedTable(
  'country',
  { reason: 'ISO countries, the same for every organization' },
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
  },
);
