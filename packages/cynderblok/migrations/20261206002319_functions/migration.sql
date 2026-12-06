-- The cynderblok schema and the settings of the tenant transaction. drizzle-kit does not model
-- functions, so they are written here, before the tables whose policies call them. No statement
-- in the kernel's migrations names the app role: `cynderblok db migrate` grants its rights in
-- code after every run.

create schema if not exists cynderblok;

-- Only the owner may create objects in `public`. The app role gets USAGE alone.
revoke create on schema public from public;

-- The tenant of the current transaction, or null when none is set. Null matches no row.
create function cynderblok.current_tenant_id() returns text
  language sql stable parallel safe
  as $$ select nullif(current_setting('app.tenant_id', true), '') $$;

-- The principals the current transaction acts as. Empty when none is set, so it overlaps no
-- access level.
create function cynderblok.current_reach() returns int[]
  language sql stable parallel safe
  as $$ select coalesce(nullif(current_setting('app.reach', true), '')::int[], '{}'::int[]) $$;
