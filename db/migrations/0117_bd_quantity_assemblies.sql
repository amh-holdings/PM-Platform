-- AHC estimating installation library, not client-owned. Versioned definitions and
-- reviewed candidate measurements are append-only. Never mutate carried takeoff or bid values.
create table if not exists public.bd_quantity_assemblies (
 id uuid primary key default gen_random_uuid(),
 name text not null check(length(btrim(name)) between 1 and 150),
 revision integer not null check(revision>0),
 kind text not null check(kind in ('linear_volume','linear_area','area_volume','count_volume')),
 estimate_code text not null check(length(btrim(estimate_code))>0),
 width_ft numeric(18,6),
 depth_in numeric(18,6),
 length_ft numeric(18,6),
 waste_pct numeric(7,4) not null check(waste_pct between 0 and 100),
 specification_url text not null check(specification_url ~* '^https?://[^[:space:]]+$'),
 notes text not null check(length(btrim(notes))>0),
 created_by uuid not null default auth.uid() references public.profiles(id),
 created_at timestamptz not null default now(),
 check(case when kind in ('linear_volume','linear_area','count_volume') then width_ft is not null and width_ft>0 and width_ft<=1000000000 else width_ft is null end),
 check(case when kind<>'linear_area' then depth_in is not null and depth_in>0 and depth_in<=1000000000 else depth_in is null end),
 check(case when kind='count_volume' then length_ft is not null and length_ft>0 and length_ft<=1000000000 else length_ft is null end)
);
create unique index if not exists bd_quantity_assemblies_revision on public.bd_quantity_assemblies(lower(btrim(name)),revision);
create table if not exists public.bd_quantity_candidates (
 id uuid primary key default gen_random_uuid(),
 opportunity_id uuid not null references public.bd_opportunities(id) on delete restrict,
 assembly_id uuid not null references public.bd_quantity_assemblies(id) on delete restrict,
 takeoff_item_id uuid not null,
 source_snapshot jsonb not null check(jsonb_typeof(source_snapshot)='object'),
 primary_quantity numeric(20,6) not null check(primary_quantity>0),
 primary_unit text not null check(primary_unit in ('LF','SF','EA')),
 candidate_quantity numeric(20,4) not null check(candidate_quantity>=0),
 candidate_unit text not null check(candidate_unit in ('SF','CY')),
 review_note text not null check(length(btrim(review_note))>0),
 reviewed_by uuid not null default auth.uid() references public.profiles(id),
 reviewed_at timestamptz not null default now()
);
create index if not exists bd_quantity_candidates_opp on public.bd_quantity_candidates(opportunity_id,reviewed_at desc);
do $$ declare t text;begin
 foreach t in array array['bd_quantity_assemblies','bd_quantity_candidates'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('drop policy if exists bd_assembly_read on public.%I',t);
  execute format('create policy bd_assembly_read on public.%I for select to authenticated using(public.current_user_role()::text=''phil'')',t);
  execute format('drop trigger if exists bd_assembly_immutable on public.%I',t);
  execute format('create trigger bd_assembly_immutable before update or delete on public.%I for each row execute function public.bd_manifest_immutable()',t);
 end loop;
end $$;
grant insert on public.bd_quantity_assemblies to authenticated;
drop policy if exists bd_assembly_insert on public.bd_quantity_assemblies;
create policy bd_assembly_insert on public.bd_quantity_assemblies for insert to authenticated with check(auth.uid()=created_by and public.current_user_role()::text='phil');
-- Capture exact current source measurement. Refuse stale expected quantities and reference-only rows.
create or replace function public.record_bd_quantity_candidate(p_opp uuid,p_assembly uuid,p_item uuid,p_expected numeric,p_expected_updated_at timestamptz,p_note text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.bd_quantity_assemblies%rowtype; i public.takeoff_items%rowtype; u text; out_unit text; area numeric; net numeric; amount numeric; result uuid;
begin
 if auth.uid() is null or coalesce(public.current_user_role()::text,'')<>'phil' then raise exception 'Not authorized'; end if;
 select * into a from public.bd_quantity_assemblies where id=p_assembly;
 select * into i from public.takeoff_items where id=p_item and opportunity_id=p_opp for share;
 if a.id is null or i.id is null or not i.is_pay_item or i.quantity is null or i.quantity<=0 or i.quantity>1000000000 or i.quantity is distinct from p_expected or i.updated_at is distinct from p_expected_updated_at then raise exception 'Source quantity missing, inactive or changed. Refresh and review.'; end if;
 u=case when a.kind='area_volume' then 'SF' when a.kind='count_volume' then 'EA' else 'LF' end;
 if upper(btrim(i.unit))<>u or (a.kind='count_volume' and trunc(i.quantity)<>i.quantity) then raise exception 'Incompatible primary quantity unit'; end if;
 if nullif(btrim(p_note),'') is null then raise exception 'Review note required'; end if;
 area=case when a.kind='area_volume' then i.quantity when a.kind='count_volume' then i.quantity*a.width_ft*a.length_ft else i.quantity*a.width_ft end;
 net=case when a.kind='linear_area' then area else area*a.depth_in/12/27 end;
 amount=round(net*(1+a.waste_pct/100),4);
 if amount>1000000000000 then raise exception 'Candidate quantity exceeds limit'; end if;
 out_unit=case when a.kind='linear_area' then 'SF' else 'CY' end;
 insert into public.bd_quantity_candidates(opportunity_id,assembly_id,takeoff_item_id,source_snapshot,primary_quantity,primary_unit,candidate_quantity,candidate_unit,review_note,reviewed_by)
 values(p_opp,p_assembly,p_item,to_jsonb(i),i.quantity,u,amount,out_unit,btrim(p_note),auth.uid()) returning id into result;
 return result;
end $$;
revoke all on function public.record_bd_quantity_candidate(uuid,uuid,uuid,numeric,timestamptz,text) from public,anon;
grant execute on function public.record_bd_quantity_candidate(uuid,uuid,uuid,numeric,timestamptz,text) to authenticated;
