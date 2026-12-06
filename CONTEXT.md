# Cynderblok glossary

**Kernel**
The `cynderblok` package: the database layer, the `cynderblok` command and the lint rules.

**App layer**
An app's own code: its schema, migrations, handlers and screens. From the kernel it imports only
the public entries, and from Drizzle only `drizzle-orm` and `drizzle-orm/pg-core`.

**Example**
An app under `examples/` that proves the kernel, such as `sales-crm`.

**Tenant**
The business whose data a row belongs to. A row in `cynderblok.tenant`; each tenant table's
`tenant_id` points at it.
_Avoid_: organization, org (Better Auth's name for it).

**Tenant table**
A `public` table declared with `tenantTable`: it has `tenant_id`, RLS, the restrictive
`tenant_isolation` policy and an index led by `tenant_id`.

**Shared table**
A `public` lookup table the same for every tenant, declared with `sharedTable` and a
reason. Its one policy, `shared_read`, lets the app role read it and nothing more.

**Schema file**
An app's `src/db/schema.ts`: its tables, declared with Drizzle. `cynderblok db generate` writes
the next migration from it, and the app's types come from it.

**Hint**
An answer to a question `db generate` cannot settle alone, such as whether a changed column name
is a rename or a new column. Passed with `--hints`.

**Tenancy**
Whether an app serves many tenants (`multi`) or one (`single`), set in `cynderblok.config.json`.
A single-tenant app has the same tables, with one tenant, `default`.

**Tenant transaction**
One transaction opened by `withTenant`, scoped to one tenant and one reach.

**Owner role**
The database role that runs migrations and owns every table.

**App role**
The database role, named for the app (`sales_crm`), that runs every app query. It owns no table,
cannot bypass RLS and cannot change the schema.

**Principal**
A user, a group, or everyone in a tenant, with an integer id in `cynderblok.principal`. An
access level stores principal ids.
_Avoid_: access group.

**Access level**
The principals a row is shared with: the row's `access_level int[]`. Only tenant tables that
declare an `accessLevel` column have one.
_Avoid_: visibility, ACL, permissions.

**Reach**
The principals a tenant transaction acts as. A transaction sees a row with an access level only
when the two overlap.

**Permission code**
A code such as `LEAD.EDIT` that names an action a role may take. The API checks it. It
decides the action; the access level decides the row.
