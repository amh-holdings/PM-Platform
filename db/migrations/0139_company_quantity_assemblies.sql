-- The existing 0117 library is explicitly AHC estimating-owned.
alter table public.bd_quantity_assemblies add column operating_company text not null default 'AHC'
  check(operating_company in ('AHC','AMH'));
drop index public.bd_quantity_assemblies_revision;
create unique index bd_quantity_assemblies_revision on public.bd_quantity_assemblies
  (operating_company,lower(btrim(name)),revision);

create function public.opportunity_operating_company(p_opportunity uuid)
returns text language plpgsql stable set search_path='' as $$
declare company text;
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.'; end if;
 select coalesce((select e.operating_company from public.service_engagements e
   where e.opportunity_id=o.id or (o.project_id is not null and e.project_id=o.project_id)
   order by (e.operating_company='AMH') desc limit 1),'AHC') into company from public.bd_opportunities o where o.id=p_opportunity;
 if company is null then raise exception 'Opportunity unavailable.'; end if;
 return company;
end
$$;
revoke execute on function public.opportunity_operating_company(uuid) from public,anon;
grant execute on function public.opportunity_operating_company(uuid) to authenticated;

create or replace function public.record_bd_quantity_candidate(p_opp uuid,p_assembly uuid,p_item uuid,p_expected numeric,p_expected_updated_at timestamptz,p_note text)
returns uuid language plpgsql security definer set search_path='' as $$
declare a public.bd_quantity_assemblies%rowtype; i public.takeoff_items%rowtype; u text; out_unit text; area numeric; net numeric; amount numeric; result uuid;
begin
 if auth.uid() is null or coalesce(public.current_user_role()::text,'')<>'phil' then raise exception 'Not authorized'; end if;
 select * into a from public.bd_quantity_assemblies where id=p_assembly;
 if a.id is null or a.operating_company is distinct from public.opportunity_operating_company(p_opp) then
   raise exception 'Select a company-owned quantity assembly for this opportunity.';
 end if;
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
alter function public.record_bd_quantity_candidate(uuid,uuid,uuid,numeric,timestamptz,text) set schema bd_commercial_private;
create function public.record_bd_quantity_candidate(p_opp uuid,p_assembly uuid,p_item uuid,p_expected numeric,p_expected_updated_at timestamptz,p_note text)
returns uuid language sql security invoker set search_path='' as $$
 select bd_commercial_private.record_bd_quantity_candidate(p_opp,p_assembly,p_item,p_expected,p_expected_updated_at,p_note)
$$;
revoke execute on function public.record_bd_quantity_candidate(uuid,uuid,uuid,numeric,timestamptz,text) from public,anon;
grant execute on function public.record_bd_quantity_candidate(uuid,uuid,uuid,numeric,timestamptz,text) to authenticated;
