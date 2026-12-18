-- Configurable package module dependencies and work budgets are frozen with each version.
alter table public.service_package_versions add column module_plan jsonb not null default '[]'
 check(jsonb_typeof(module_plan)='array' and jsonb_array_length(module_plan)<=50);
alter table public.service_package_scopes add column delivery_start date;
create function public.validate_package_module_plan()
returns trigger language plpgsql set search_path='' as $$
declare row jsonb;
declare ids uuid[];
declare dependencies uuid[];
declare node uuid;
declare hours numeric;
declare offset_days integer;
begin
 ids:=new.module_ids||new.optional_module_ids;
 if jsonb_array_length(new.module_plan)=0 then
  select jsonb_agg(jsonb_build_object('module_id',id,'label',name,'planning_hours',planning_hours,
    'due_offset_days',null,'dependency_ids','[]'::jsonb) order by array_position(ids,id))
    into new.module_plan from public.service_catalog_versions where id=any(ids);
 end if;
 if new.module_plan is null or jsonb_array_length(new.module_plan)<>cardinality(ids)
   or cardinality(ids)<>(select count(distinct value->>'module_id') from jsonb_array_elements(new.module_plan))
   then raise exception 'Provide one work definition for each selected module.'; end if;
 for row in select value from jsonb_array_elements(new.module_plan) loop
  node:=(row->>'module_id')::uuid;
  hours:=(row->>'planning_hours')::numeric;
  offset_days:=(row->>'due_offset_days')::integer;
  if node is null or not node=any(ids) or length(btrim(coalesce(row->>'label',''))) not between 1 and 180
    or (hours is not null and hours not between 0 and 1000000)
    or (offset_days is not null and offset_days not between 0 and 3650)
    or jsonb_typeof(coalesce(row->'dependency_ids','[]'))<>'array' then raise exception 'Invalid work definition.'; end if;
  select coalesce(array_agg(value::uuid),'{}') into dependencies from jsonb_array_elements_text(coalesce(row->'dependency_ids','[]'));
  if node=any(dependencies) or not dependencies<@ids or cardinality(dependencies)<>(select count(distinct d) from unnest(dependencies) d)
    then raise exception 'Choose distinct dependency modules in the same package.';end if;
  if exists(with recursive ancestors(id) as (
    select unnest(dependencies) union
    select (d.value)::uuid from ancestors a
      join lateral jsonb_array_elements(new.module_plan) p(value) on (p.value->>'module_id')::uuid=a.id
      join lateral jsonb_array_elements_text(coalesce(p.value->'dependency_ids','[]')) d(value) on true
  ) select 1 from ancestors where id=node) then raise exception 'Package dependencies contain a cycle.';end if;
 end loop;
 return new;
end
$$;
create trigger validate_package_module_plan before insert on public.service_package_versions
 for each row execute function public.validate_package_module_plan();
grant insert(module_plan) on public.service_package_versions to authenticated;
grant insert(delivery_start) on public.service_package_scopes to authenticated;

create table public.service_scope_work (
  scope_id uuid not null references public.service_package_scopes(id) on delete restrict,
  module_id uuid not null references public.service_catalog_versions(id) on delete restrict,
  label text not null,
  dependency_ids uuid[] not null,
  planning_hours numeric(12,2),
  status text not null default 'planned' check(status in ('planned','working','blocked','verified')),
  responsible_party text check(length(btrim(responsible_party)) between 1 and 150),
  due_on date,
  evidence_url text check(evidence_url ~* '^https?://[^[:space:]]+$'),
  note text check(length(note)<=2000),
  verified_by uuid references public.profiles(id),
  verified_at timestamptz,
  primary key(scope_id,module_id),
  check(status<>'verified' or num_nonnulls(responsible_party,evidence_url,verified_by,verified_at)=4)
);
create function bd_commercial_private.seed_scope_work()
returns trigger language plpgsql security definer set search_path='' as $$
declare package public.service_package_versions%rowtype;
declare ids uuid[];
declare row jsonb;
declare dependencies uuid[];
begin
 select * into package from public.service_package_versions where id=new.package_version_id;
 ids:=package.module_ids||new.selected_addons;
 if jsonb_array_length(package.module_plan)=0 then
   select jsonb_agg(jsonb_build_object('module_id',id,'label',name,'planning_hours',planning_hours,
    'due_offset_days',null,'dependency_ids','[]'::jsonb)) into package.module_plan
    from public.service_catalog_versions where id=any(ids);
 end if;
 for row in
  select value from jsonb_array_elements(package.module_plan) where (value->>'module_id')::uuid=any(ids)
 loop
  select coalesce(array_agg(value::uuid),'{}') into dependencies from jsonb_array_elements_text(coalesce(row->'dependency_ids','[]'));
  if not dependencies<@ids then raise exception 'Include the dependency modules required by the selected scope.';end if;
  insert into public.service_scope_work(scope_id,module_id,label,dependency_ids,planning_hours,due_on)
   values(new.id,(row->>'module_id')::uuid,row->>'label',dependencies,(row->>'planning_hours')::numeric,
    new.delivery_start+(row->>'due_offset_days')::integer);
 end loop;
 return new;
end
$$;
revoke execute on function bd_commercial_private.seed_scope_work() from public,anon,authenticated;
create trigger seed_scope_work after insert on public.service_package_scopes for each row execute function bd_commercial_private.seed_scope_work();
create function public.verify_scope_work()
returns trigger language plpgsql set search_path='' as $$
begin
 if old.status='verified' then raise exception 'Retain the verified delivery milestone; create a revised scope for changes.';end if;
 if new.status='verified' then
  if exists(select 1 from public.service_scope_work where scope_id=new.scope_id and module_id=any(new.dependency_ids) and status<>'verified') then
   raise exception 'Verify all prerequisite module deliverables first.';end if;
  new.verified_by:=auth.uid();new.verified_at:=now();
 end if;
 return new;
end
$$;
create trigger verify_scope_work before update on public.service_scope_work for each row execute function public.verify_scope_work();
alter table public.service_scope_work enable row level security;
revoke all on public.service_scope_work from public,anon,authenticated;
grant select on public.service_scope_work to authenticated;
grant update(status,responsible_party,due_on,evidence_url,note) on public.service_scope_work to authenticated;
create policy scope_work_internal on public.service_scope_work for all to authenticated
 using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid() is not null);
insert into public.service_scope_work(scope_id,module_id,label,dependency_ids,planning_hours)
select scope.id,module.id,module.name,'{}'::uuid[],module.planning_hours
from public.service_package_scopes scope
join public.service_package_versions pkg on pkg.id=scope.package_version_id
join public.service_catalog_versions module on module.id=any(pkg.module_ids||scope.selected_addons)
on conflict do nothing;
