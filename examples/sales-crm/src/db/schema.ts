/**
 * The sales-crm tables. Every table is a tenant table: its rows belong to one tenant.
 * After a change here, run `pnpm exec cynderblok db generate --name <change>` and commit the
 * migration it writes.
 */
import { sql } from 'drizzle-orm';
import { check, integer, numeric, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { accessLevel, tenantId, tenantReference, tenantTable } from 'cynderblok/schema';

/** A member of the sales team. */
export const salesperson = tenantTable(
  'salesperson',
  {
    tenantId: tenantId(),
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(),
    email: text('email').notNull(),
  },
  (t) => [uniqueIndex('salesperson_tenant_id_email_key').on(t.tenantId, sql`lower(${t.email})`)],
);

/** A business the team sells to. */
export const company = tenantTable(
  'company',
  {
    tenantId: tenantId(),
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    name: text('name').notNull(),
    website: text('website'),
    ownerId: integer('owner_id'),
  },
  (t) => [tenantReference(t, t.ownerId, salesperson)],
);

/** A person at a company. */
export const contact = tenantTable(
  'contact',
  {
    tenantId: tenantId(),
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    companyId: integer('company_id'),
    name: text('name').notNull(),
    email: text('email'),
    phone: text('phone'),
  },
  (t) => [tenantReference(t, t.companyId, company)],
);

/** A sales opportunity. Each lead is shared with chosen salespeople, groups or everyone, through
 * its access level. */
export const lead = tenantTable(
  'lead',
  {
    tenantId: tenantId(),
    accessLevel: accessLevel(),
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    title: text('title').notNull(),
    contactId: integer('contact_id'),
    companyId: integer('company_id'),
    ownerId: integer('owner_id'),
    status: text('status').notNull().default('new'),
    value: numeric('value', { precision: 12, scale: 2 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('lead_status_check', sql`${t.status} in ('new', 'qualified', 'won', 'lost')`),
    tenantReference(t, t.contactId, contact),
    tenantReference(t, t.companyId, company),
    tenantReference(t, t.ownerId, salesperson),
  ],
);
