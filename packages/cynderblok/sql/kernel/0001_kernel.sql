-- The kernel schema: organizations, principals and the settings of the tenant transaction. App
-- tables live in `public`, defined with `tenantTable` and `sharedTable` from `cynderblok/schema`.
-- No statement here names the app role: `cynderblok db migrate` grants its rights in code after
-- every run.

create schema if not exists kernel;

-- Only the owner may create objects in `public`. The app role gets USAGE alone.
revoke create on schema public from public;

------------------------------------------------------------------------------------------------
-- Settings of the tenant transaction
------------------------------------------------------------------------------------------------

-- The organization of the current transaction, or null when none is set. Null matches no row.
create function kernel.current_org_id() returns text
  language sql stable parallel safe
  as $$ select nullif(current_setting('app.org_id', true), '') $$;

-- The principals the current transaction acts as. Empty when none is set, so it overlaps no
-- access level.
create function kernel.current_reach() returns int[]
  language sql stable parallel safe
  as $$ select coalesce(nullif(current_setting('app.reach', true), '')::int[], '{}'::int[]) $$;

------------------------------------------------------------------------------------------------
-- Organizations and principals
------------------------------------------------------------------------------------------------

create table kernel.organization (
  id text primary key check (id <> ''),
  name text not null,
  slug text unique,
  created_at timestamptz not null default now()
);

-- RLS is on but not forced: the app role sees its own organization, and the owner, which seeds
-- organizations and principals, is not bound by it.
alter table kernel.organization enable row level security;
create policy tenant_rows on kernel.organization for all using (true) with check (true);
create policy tenant_isolation on kernel.organization as restrictive for all
  using (id = kernel.current_org_id()) with check (id = kernel.current_org_id());

-- A user, a group, or everyone in an organization. An access level stores principal ids, so
-- "everyone" is an explicit principal and an empty access level never means public.
create table kernel.principal (
  id int generated always as identity primary key,
  org_id text not null references kernel.organization (id) on delete cascade,
  kind text not null check (kind in ('user', 'group', 'everyone')),
  ref text,
  check ((kind = 'everyone') = (ref is null)),
  unique nulls not distinct (org_id, kind, ref)
);

create index principal_org_id_idx on kernel.principal (org_id);

alter table kernel.principal enable row level security;
create policy tenant_rows on kernel.principal for all using (true) with check (true);
create policy tenant_isolation on kernel.principal as restrictive for all
  using (org_id = kernel.current_org_id()) with check (org_id = kernel.current_org_id());

create function kernel.create_everyone_principal() returns trigger
  language plpgsql
  as $$
begin
  insert into kernel.principal (org_id, kind, ref) values (new.id, 'everyone', null);
  return new;
end
$$;

create trigger organization_everyone_principal
  after insert on kernel.organization
  for each row execute function kernel.create_everyone_principal();

revoke execute on function kernel.create_everyone_principal() from public;
