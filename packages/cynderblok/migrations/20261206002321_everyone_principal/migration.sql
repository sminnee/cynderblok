-- Each new tenant gets its "everyone" principal. drizzle-kit does not model triggers.
create function cynderblok.create_everyone_principal() returns trigger
  language plpgsql
  as $$
begin
  insert into cynderblok.principal (tenant_id, kind, ref) values (new.id, 'everyone', null);
  return new;
end
$$;

create trigger tenant_everyone_principal
  after insert on cynderblok.tenant
  for each row execute function cynderblok.create_everyone_principal();

revoke execute on function cynderblok.create_everyone_principal() from public;
