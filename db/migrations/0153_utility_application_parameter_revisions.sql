-- Application parameters are revisioned against the existing permit application events.
create table public.service_utility_application_revisions(
 id uuid primary key default gen_random_uuid(),case_id uuid not null references public.service_interconnection_cases(id) on delete restrict,
 permit_application_id uuid not null unique references public.service_permit_events(id) on delete restrict,
 revision text not null check(length(btrim(revision)) between 1 and 100),poi text not null check(length(btrim(poi)) between 1 and 300),
 mw_ac numeric(12,4) check(mw_ac between 0 and 100000),mw_dc numeric(12,4) check(mw_dc between 0 and 100000),
 export_mw numeric(12,4) check(export_mw between 0 and 100000),charging_mw numeric(12,4) check(charging_mw between 0 and 100000),
 applicability_note text not null check(length(btrim(applicability_note)) between 1 and 2000),source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
 created_at timestamptz not null default now(),created_by uuid not null default auth.uid() references public.profiles(id),unique(case_id,revision)
);
create function public.validate_utility_application_revision() returns trigger language plpgsql security definer set search_path='' as $$
declare p uuid;
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized';end if;
 select permit_id into p from public.service_interconnection_cases where id=new.case_id;
 if p is null then raise exception 'Utility case unavailable';end if;
 perform id from public.service_permits where id=p for update;
 if not exists(select 1 from public.service_permits where id=p and status in ('research','ready','revision_required')) or not exists(select 1 from public.service_permit_events where id=new.permit_application_id and permit_id=p and kind='application') then raise exception 'Retain a new application revision during research or agency revision; the application must belong to this case';end if;
 if exists(select 1 from public.service_permit_events where permit_id=p and kind='submitted' and related_event_id=new.permit_application_id) then raise exception 'Application revision already submitted';end if;
 return new;
end $$;
revoke execute on function public.validate_utility_application_revision() from public,anon,authenticated;
create trigger utility_application_revision_validate before insert on public.service_utility_application_revisions for each row execute function public.validate_utility_application_revision();
create trigger utility_application_revision_immutable before update or delete on public.service_utility_application_revisions for each row execute function public.bd_manifest_immutable();
alter table public.service_utility_application_revisions enable row level security;
revoke all on public.service_utility_application_revisions from public,anon,authenticated;
grant select on public.service_utility_application_revisions to authenticated;
grant insert(case_id,permit_application_id,revision,poi,mw_ac,mw_dc,export_mw,charging_mw,applicability_note,source_url) on public.service_utility_application_revisions to authenticated;
create policy utility_application_revision_internal on public.service_utility_application_revisions for all to authenticated using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);

alter table public.service_utility_events add column application_revision_id uuid references public.service_utility_application_revisions(id) on delete restrict;
create function public.current_utility_revision(p_case uuid) returns uuid language sql stable security invoker set search_path='' as $$
 select id from public.service_utility_application_revisions where case_id=p_case order by created_at desc,id desc limit 1
$$;
revoke execute on function public.current_utility_revision(uuid) from public,anon;
grant execute on function public.current_utility_revision(uuid) to authenticated;
create function public.bind_utility_revision_event() returns trigger language plpgsql security definer set search_path='' as $$
declare p uuid;
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized';end if;
 select permit_id into p from public.service_interconnection_cases where id=new.case_id;
 perform id from public.service_permits where id=p for update;
 new.application_revision_id:=public.current_utility_revision(new.case_id);
 if new.kind='authorization' and new.application_revision_id is not null then
  if not exists(select 1 from public.service_utility_application_revisions r join public.service_permit_events ev on ev.related_event_id=r.permit_application_id and ev.kind='submitted' and ev.event_on<=new.event_on where r.id=new.application_revision_id) then raise exception 'Current utility application revision has not been submitted';end if;
  if exists(select 1 from public.service_utility_requirements r where r.case_id=new.case_id and r.required_for_authorization and not exists(select 1 from public.service_utility_events ev where ev.requirement_id=r.id and ev.kind='requirement_resolved' and ev.application_revision_id=new.application_revision_id and ev.event_on<=new.event_on)) then raise exception 'Resolve or reconfirm all required studies for the current utility application revision';end if;
 end if;
 return new;
end $$;
revoke execute on function public.bind_utility_revision_event() from public,anon,authenticated;
create trigger application_revision_event before insert on public.service_utility_events for each row execute function public.bind_utility_revision_event();
create function public.enforce_current_utility_submission() returns trigger language plpgsql set search_path='' as $$
declare latest uuid;
begin
 if new.kind<>'submitted' then return new;end if;
 select r.permit_application_id into latest from public.service_interconnection_cases c join public.service_utility_application_revisions r on r.id=public.current_utility_revision(c.id) where c.permit_id=new.permit_id;
 if latest is not null and latest is distinct from new.related_event_id then raise exception 'Submit the current reviewed utility application revision';end if;
 return new;
end $$;
create trigger utility_current_application_submission before insert on public.service_permit_events for each row execute function public.enforce_current_utility_submission();
create function public.utility_current_authorized(p_case uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.service_utility_events ev where ev.case_id=p_case and ev.kind='authorization' and ev.application_revision_id is not distinct from public.current_utility_revision(p_case))
 and not exists(select 1 from public.service_utility_requirements r where r.case_id=p_case and r.required_for_authorization and not exists(select 1 from public.service_utility_events ev where ev.requirement_id=r.id and ev.kind='requirement_resolved' and ev.application_revision_id is not distinct from public.current_utility_revision(p_case)))
$$;
revoke execute on function public.utility_current_authorized(uuid) from public,anon;
grant execute on function public.utility_current_authorized(uuid) to authenticated;
create or replace function public.enforce_utility_permit_authorization() returns trigger language plpgsql set search_path='' as $$
declare utility_case uuid;
begin
 if new.status not in ('approved','closed') or new.status=old.status then return new;end if;
 select id into utility_case from public.service_interconnection_cases where permit_id=new.id;
 if utility_case is not null and not public.utility_current_authorized(utility_case) then raise exception 'Document actual utility authorization and resolve all required utility conditions for the current application revision.';end if;
 return new;
end $$;

create or replace function public.precon_schedule_sources(p_engagement uuid)
returns table(key text,label text,kind text,duration integer,start_on date,due_on date,source_url text,dependencies text[],crew_pool text,crew_count integer,fingerprint text)
language sql stable security invoker set search_path='' as $$
 with e as (select * from public.service_engagements where id=p_engagement and public.current_user_role()::text='phil'),
 opp as (select o.id from public.bd_opportunities o join e on e.opportunity_id=o.id or (e.project_id is not null and e.project_id=o.project_id))
 select 'scope/'||w.scope_id||'/'||w.module_id,w.label,'scope',null::integer,null::date,w.due_on,coalesce(w.evidence_url,s.review_source),
 array(select 'scope/'||w.scope_id||'/'||d from unnest(w.dependency_ids) d),null::text,null::integer,md5(to_jsonb(w)::text)
 from public.service_scope_work w join public.service_package_scopes s on s.id=w.scope_id join e on e.id=s.engagement_id
 union all select 'permit/'||p.id,p.title,'permit',p.review_days+p.owner_extra_cycles*(p.review_days+p.turnaround_days),p.start_on,p.target_on,p.research_url,
 array(select 'permit/'||d.predecessor_id from public.service_permit_dependencies d where d.permit_id=p.id),null,null,md5(to_jsonb(p)::text||coalesce((select string_agg(d.predecessor_id::text,',' order by d.predecessor_id) from public.service_permit_dependencies d where d.permit_id=p.id),'')||coalesce((select public.current_utility_revision(c.id)::text from public.service_interconnection_cases c where c.permit_id=p.id),'')||coalesce((select string_agg(ev.id::text,',' order by ev.id) from public.service_utility_events ev join public.service_interconnection_cases c on c.id=ev.case_id where c.permit_id=p.id),''))
 from public.service_permits p join e on e.id=p.engagement_id
 union all select 'drawing/'||d.id,d.document_code||' '||d.title||' · '||d.revision,'drawing',null,null,d.due_on,d.source_url,'{}',null,null,md5(to_jsonb(d)::text)
 from public.engineering_deliverable_revisions d join e on e.id=d.engagement_id where d.status<>'superseded'
 union all select 'crew/'||c.id,'Crew estimate '||c.revision,'crew',c.workdays,c.schedule_start,null,c.source_url,'{}',c.crew_version_id::text,c.crew_count,md5(to_jsonb(c)::text||to_jsonb(l)::text)
 from public.crew_estimate_versions c join opp on opp.id=c.opportunity_id join public.crew_estimate_publications pub on pub.estimate_id=c.id join public.bid_sheet_lines l on l.id=c.line_id and l.carry_bidder_id=pub.bidder_id
 union all select 'quote/'||q.id,coalesce(q.snapshot#>>'{bidder,firm}','Confirmed quote')||' · '||q.confirmed_at::date,'quote',null,null,null,r.review_source,'{}',null,null,md5(to_jsonb(q)::text||to_jsonb(r)::text)
 from public.rfp_bid_versions q join opp on opp.id=q.opportunity_id join lateral (select * from public.bd_quote_vendor_reviews rev where rev.quote_version_id=q.id and rev.valid_until>=current_date order by rev.created_at desc limit 1) r on true
$$;

create function public.finalize_current_utility_handoff() returns trigger language plpgsql set search_path='' as $$
declare pending integer;
begin
 select count(*) into pending from public.service_interconnection_cases c join public.service_permits p on p.id=c.permit_id where p.engagement_id=new.engagement_id and not public.utility_current_authorized(c.id);
 if pending>0 then new.snapshot:=new.snapshot||jsonb_build_object('pending_utility',pending,'readiness','blocked');end if;
 return new;
end $$;
create trigger zzz_current_utility_handoff before insert on public.preaward_handoff_versions for each row execute function public.finalize_current_utility_handoff();
