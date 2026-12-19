-- Independent contracted scopes can carry their own permit and utility dependencies.
alter table public.service_permits add column scope_id uuid references public.service_package_scopes(id) on delete restrict;
grant insert(scope_id) on public.service_permits to authenticated;
create function public.validate_permit_contracted_scope() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if old.scope_id is distinct from new.scope_id then raise exception 'Permit contracted scope is retained';end if;
  return new;
 end if;
 if new.scope_id is not null and not exists(select 1 from public.service_package_scopes s join public.service_scope_work w on w.scope_id=s.id join public.service_catalog_versions c on c.id=w.module_id where s.id=new.scope_id and s.engagement_id=new.engagement_id and c.service_code='permitting') then raise exception 'Choose a permitting scope from this engagement';end if;
 return new;
end $$;
create trigger permit_contracted_scope_validate before insert or update on public.service_permits for each row execute function public.validate_permit_contracted_scope();
