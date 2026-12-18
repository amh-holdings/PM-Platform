-- Task economics retain reviewed role assumptions and actual labor cost evidence.
create table public.service_retainer_role_costs(
 id uuid primary key default gen_random_uuid(),plan_id uuid not null references public.service_retainer_usage(id) on delete restrict,
 phase text not null check(phase in ('plan','actual')),role_name text not null check(length(btrim(role_name)) between 1 and 150),
 traditional_hours numeric(12,2) check(traditional_hours between 0 and 1000000),assisted_hours numeric(12,2) check(assisted_hours between 0 and 1000000),
 actual_hours numeric(12,2) check(actual_hours between 0 and 1000000),rate_cents bigint not null check(rate_cents between 0 and 100000000),
 rate_source text not null check(rate_source ~* '^https?://[^[:space:]]+$'),evidence_url text not null check(evidence_url ~* '^https?://[^[:space:]]+$'),
 source_ref text not null check(length(btrim(source_ref)) between 1 and 150),posted_on date check(posted_on<=current_date),
 ledger_id uuid unique references public.service_actual_costs(id) on delete restrict,
 created_at timestamptz not null default now(),created_by uuid not null default auth.uid() references public.profiles(id),
 check((phase='plan' and traditional_hours is not null and assisted_hours is not null and actual_hours is null and posted_on is null and ledger_id is null) or
  (phase='actual' and actual_hours is not null and traditional_hours is null and assisted_hours is null and posted_on is not null))
);
create unique index retainer_role_cost_once on public.service_retainer_role_costs(plan_id,phase,lower(btrim(role_name)));
create function public.validate_retainer_role_cost() returns trigger language plpgsql security definer set search_path='' as $$
declare plan public.service_retainer_usage%rowtype;
declare actual public.service_retainer_usage%rowtype;
declare cost bigint;
declare ledger public.service_actual_costs%rowtype;
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized';end if;
 select * into plan from public.service_retainer_usage where id=new.plan_id for update;
 if plan.id is null or plan.planned_units is null then raise exception 'Choose a retained planned task';end if;
 if new.phase='plan' then
  if (plan.traditional_hours is not null and new.traditional_hours+coalesce((select sum(traditional_hours) from public.service_retainer_role_costs where plan_id=plan.id and phase='plan'),0)>plan.traditional_hours) or
   (plan.assisted_hours is not null and new.assisted_hours+coalesce((select sum(assisted_hours) from public.service_retainer_role_costs where plan_id=plan.id and phase='plan'),0)>plan.assisted_hours) then raise exception 'Role allocations exceed the retained task-hour assumptions';end if;
 else
  select * into actual from public.service_retainer_usage where plan_id=plan.id and actual_units is not null;
  if actual.id is null or actual.actual_human_hours is null or new.actual_hours+coalesce((select sum(actual_hours) from public.service_retainer_role_costs where plan_id=plan.id and phase='actual'),0)>actual.actual_human_hours then raise exception 'Role actuals must reconcile within recorded human time';end if;
  cost:=round(new.actual_hours*new.rate_cents);
  if cost>0 then
   select * into ledger from public.service_actual_costs where engagement_id=plan.engagement_id and source_url=new.evidence_url and source_ref=new.source_ref;
   if ledger.id is null then
    insert into public.service_actual_costs(engagement_id,kind,posted_on,cents,description,source_url,source_ref) values(plan.engagement_id,'labor',new.posted_on,cost,left(plan.task||' / '||new.role_name,1000),new.evidence_url,new.source_ref) returning * into ledger;
   end if;
   if ledger.kind<>'labor' or ledger.posted_on<>new.posted_on or ledger.cents<>cost then raise exception 'Existing cost evidence has different recorded labor terms';end if;
   new.ledger_id:=ledger.id;
  end if;
 end if;
 return new;
end $$;
revoke execute on function public.validate_retainer_role_cost() from public,anon,authenticated;
create trigger retainer_role_cost_validate before insert on public.service_retainer_role_costs for each row execute function public.validate_retainer_role_cost();
create trigger retainer_role_cost_immutable before update or delete on public.service_retainer_role_costs for each row execute function public.bd_manifest_immutable();
alter table public.service_retainer_role_costs enable row level security;
revoke all on public.service_retainer_role_costs from public,anon,authenticated;
grant select on public.service_retainer_role_costs to authenticated;
grant insert(plan_id,phase,role_name,traditional_hours,assisted_hours,actual_hours,rate_cents,rate_source,evidence_url,source_ref,posted_on) on public.service_retainer_role_costs to authenticated;
create policy retainer_role_cost_internal on public.service_retainer_role_costs for all to authenticated using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);
