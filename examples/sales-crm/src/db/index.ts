/** The sales-crm tenant handle. The tables are in `schema.ts`. */
import { createTenantDatabase, loadDatabaseUrl } from 'cynderblok/db';

/** Opens the pool as the sales_crm app role. Single-tenant: `tenancy` must match
 * `cynderblok.config.json`. */
export function openDatabase(env: NodeJS.ProcessEnv = process.env) {
  return createTenantDatabase({ url: loadDatabaseUrl(env, 'sales-crm'), tenancy: 'single' });
}
