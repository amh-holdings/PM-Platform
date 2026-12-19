-- A scoped Rapid handoff must incorporate the latest reviewed feasibility decision.
create function public.finalize_precon_feasibility_handoff() returns trigger
language plpgsql set search_path='' as $$
declare engagement public.service_engagements%rowtype;
declare assessment public.feasibility_review_versions%rowtype;
declare ready boolean;
begin
 select * into engagement from public.service_engagements where id=new.engagement_id;
 if engagement.engagement_type='rapid_precon' and 'feasibility'=any(engagement.service_codes) then
  select * into assessment from public.feasibility_review_versions
   where engagement_id=new.engagement_id order by reviewed_at desc,id desc limit 1;
  ready:=coalesce(assessment.decision='advance',false)
   and (not exists(select 1 from public.service_interconnection_cases c
     join public.service_permits p on p.id=c.permit_id where p.engagement_id=new.engagement_id)
     or assessment.utility_capacity='documented');
  new.snapshot:=new.snapshot||jsonb_build_object('feasibility_ready',ready,
   'feasibility_revision',assessment.revision,'feasibility_decision',assessment.decision);
  if not ready then new.snapshot:=jsonb_set(new.snapshot,'{readiness}','"blocked"');end if;
 end if;
 return new;
end $$;
create trigger zzzzz_precon_feasibility_handoff before insert on public.preaward_handoff_versions
 for each row execute function public.finalize_precon_feasibility_handoff();
