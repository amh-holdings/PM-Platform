-- Structured crew roles and equipment can derive the reviewed per-shift cost.
-- Aggregate reviewed versions remain compatible for existing estimating users.
alter table public.crew_assembly_versions
 add column labor_roles jsonb not null default '[]' check(jsonb_typeof(labor_roles)='array' and jsonb_array_length(labor_roles)<=30),
 add column equipment_items jsonb not null default '[]' check(jsonb_typeof(equipment_items)='array' and jsonb_array_length(equipment_items)<=30);
grant insert(labor_roles,equipment_items) on public.crew_assembly_versions to authenticated;
create function public.calculate_crew_resource_basis()
returns trigger language plpgsql set search_path='' as $$
declare entry record;
declare total numeric:=0;
begin
 if jsonb_array_length(new.labor_roles)>0 then
  if new.shift_hours is null then raise exception 'Provide shift hours for the structured labor basis.';end if;
  for entry in select * from jsonb_to_recordset(new.labor_roles) as x(role text,classification text,workers integer,
    hourly_cents bigint,regular_hours numeric,overtime_hours numeric,overtime_multiplier numeric) loop
   if length(btrim(coalesce(entry.role,''))) not between 1 and 100 or length(btrim(coalesce(entry.classification,''))) not between 1 and 100
    or entry.workers is null or entry.workers not between 1 and 100
    or entry.hourly_cents is null or entry.hourly_cents not between 0 and 100000000
    or entry.regular_hours is null or entry.regular_hours not between 0 and 24
    or entry.overtime_hours is null or entry.overtime_hours not between 0 and 24
    or entry.overtime_multiplier is null or entry.overtime_multiplier not between 1 and 5
    or entry.regular_hours+entry.overtime_hours<>new.shift_hours then raise exception 'Review roles, workers, burdened rates and shift/overtime hours.';end if;
   total:=total+round(entry.workers*entry.hourly_cents*(entry.regular_hours+entry.overtime_hours*entry.overtime_multiplier));
  end loop;
  new.labor_per_shift_cents:=total;
 end if;
 if jsonb_array_length(new.equipment_items)>0 then
  total:=0;
  for entry in select * from jsonb_to_recordset(new.equipment_items) as x(name text,units integer,rate_cents bigint,basis text) loop
   if length(btrim(coalesce(entry.name,''))) not between 1 and 100 or entry.units is null or entry.units not between 1 and 100
    or entry.rate_cents is null or entry.rate_cents not between 0 and 1000000000
    or coalesce(entry.basis,'') not in ('hour','shift') or (entry.basis='hour' and new.shift_hours is null)
    then raise exception 'Review equipment quantities and sourced hourly or shift rates.';end if;
   total:=total+round(entry.units*entry.rate_cents*case when entry.basis='hour' then new.shift_hours else 1 end);
  end loop;
  new.equipment_per_shift_cents:=total;
 end if;
 return new;
end
$$;
create trigger crew_resource_basis before insert on public.crew_assembly_versions for each row execute function public.calculate_crew_resource_basis();

alter table public.crew_estimate_versions
 add column schedule_start date,
 add column work_week integer not null default 5 check(work_week in (5,6)),
 add column nonworking_dates date[] not null default '{}' check(cardinality(nonworking_dates)<=100),
 add column recovery_dates date[] not null default '{}' check(cardinality(recovery_dates)<=100);
grant insert(schedule_start,work_week,nonworking_dates,recovery_dates) on public.crew_estimate_versions to authenticated;
create function public.validate_crew_calendar()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.nonworking_dates&&new.recovery_dates or array_position(new.nonworking_dates,null) is not null
   or array_position(new.recovery_dates,null) is not null then raise exception 'Calendar exceptions must be distinct and nonconflicting.';end if;
 return new;
end
$$;
create trigger crew_calendar_validate before insert on public.crew_estimate_versions for each row execute function public.validate_crew_calendar();

create table public.crew_field_actual_evidence (
 id uuid primary key default gen_random_uuid(),
 estimate_id uuid not null references public.crew_estimate_versions(id) on delete restrict,
 event_on date not null check(event_on<=current_date),
 produced_quantity numeric(14,4) not null check(produced_quantity between 0 and 1000000000),
 crew_shifts numeric(14,4) not null check(crew_shifts between .0001 and 1000000),
 human_hours numeric(14,4) not null check(human_hours between 0 and 1000000),
 actual_direct_cents bigint not null check(actual_direct_cents between 0 and 1000000000000),
 source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
 source_ref text not null check(length(btrim(source_ref)) between 1 and 150),
 conditions text not null check(length(btrim(conditions)) between 1 and 2000),
 review_source text not null check(review_source ~* '^https?://[^[:space:]]+$'),
 created_by uuid not null default auth.uid() references public.profiles(id),
 created_at timestamptz not null default now(),
 unique(estimate_id,source_ref)
);
create function public.validate_crew_field_evidence()
returns trigger language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.crew_estimate_publications where estimate_id=new.estimate_id) then
   raise exception 'Link field evidence to a reviewed published crew scenario.';end if;
 return new;
end
$$;
create trigger crew_field_validate before insert on public.crew_field_actual_evidence for each row execute function public.validate_crew_field_evidence();
create trigger crew_field_immutable before update or delete on public.crew_field_actual_evidence for each row execute function public.bd_manifest_immutable();
alter table public.crew_field_actual_evidence enable row level security;
revoke all on public.crew_field_actual_evidence from public,anon,authenticated;
grant select on public.crew_field_actual_evidence to authenticated;
grant insert(estimate_id,event_on,produced_quantity,crew_shifts,human_hours,actual_direct_cents,source_url,source_ref,conditions,review_source)
 on public.crew_field_actual_evidence to authenticated;
create policy crew_field_internal on public.crew_field_actual_evidence for all to authenticated
 using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);
