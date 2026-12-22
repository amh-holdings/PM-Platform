-- Retain the reviewed contract inputs before importing any project financial data.
-- Source documents stay private; the review stores source names, hashes, page references and selected terms.
create table public.rapid_contract_reviews (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.service_engagements(id) on delete restrict,
  revision text not null check(length(btrim(revision)) between 1 and 50),
  source_url text not null check(source_url ~* '^https?://[^[:space:]]+$' and length(source_url)<=1000),
  source_manifest jsonb not null check(jsonb_typeof(source_manifest)='array' and jsonb_array_length(source_manifest)<=10),
  price_cents bigint check(price_cents between 0 and 99999999999),
  owner_terms_days integer check(owner_terms_days between 0 and 365),
  retainage_pct numeric(5,2) check(retainage_pct between 0 and 100),
  retainage_release_event text check(retainage_release_event in ('substantial_completion','final_completion','cod_plus_30','cod_plus_60')),
  scope_notes jsonb not null check(jsonb_typeof(scope_notes)='array' and jsonb_array_length(scope_notes)<=8),
  sov jsonb not null check(jsonb_typeof(sov)='array' and jsonb_array_length(sov)<=200),
  review_note text not null check(length(btrim(review_note)) between 1 and 3000),
  applied_project_id uuid references public.projects(id) on delete restrict,
  applied_terms boolean not null default false,
  applied_sov boolean not null default false,
  created_scope boolean not null default false,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(engagement_id,revision)
);
alter table public.rapid_contract_reviews enable row level security;
revoke all on public.rapid_contract_reviews from public,anon,authenticated;
grant select on public.rapid_contract_reviews to authenticated;
create policy rapid_contract_internal on public.rapid_contract_reviews for select to authenticated
  using(public.current_user_role()::text='phil');
create trigger rapid_contract_review_immutable before update or delete on public.rapid_contract_reviews
  for each row execute function public.bd_manifest_immutable();

create function public.save_rapid_contract_review(p_engagement uuid,p_revision text,p_source text,p_manifest jsonb,
 p_price bigint,p_terms integer,p_retainage numeric,p_scope jsonb,p_sov jsonb,p_note text,
 p_apply_terms boolean,p_apply_sov boolean,p_create_scope boolean,p_release text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare engagement public.service_engagements%rowtype;
declare project public.projects%rowtype;
declare project_id uuid;
declare review_id uuid;
declare existing public.rapid_contract_reviews%rowtype;
declare item jsonb;
declare total bigint;
declare modules uuid[]:='{}';
declare module_id uuid;
declare package_id uuid;
declare created_scope_id uuid;
declare display_name text;
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized'; end if;
 select * into engagement from public.service_engagements where id=p_engagement for update;
 if engagement.id is null or engagement.engagement_type<>'rapid_precon' then raise exception 'Rapid Precon engagement required';end if;
 if p_apply_terms is null or p_apply_sov is null or p_create_scope is null or p_revision is null or length(btrim(p_revision)) not between 1 and 50
   or p_source is null or p_source !~* '^https?://[^[:space:]]+$' or length(p_source)>1000
   or p_note is null or length(btrim(p_note)) not between 1 and 3000
   or p_manifest is null or jsonb_typeof(p_manifest)<>'array' or jsonb_array_length(p_manifest)>10
   or p_scope is null or jsonb_typeof(p_scope)<>'array' or jsonb_array_length(p_scope)>8
   or p_sov is null or jsonb_typeof(p_sov)<>'array' or jsonb_array_length(p_sov)>200
   or (p_price is not null and p_price not between 0 and 99999999999)
   or (p_terms is not null and p_terms not between 0 and 365)
   or (p_retainage is not null and (p_retainage not between 0 and 100 or p_retainage<>round(p_retainage,2)))
   or (p_release is not null and p_release not in ('substantial_completion','final_completion','cod_plus_30','cod_plus_60')) then raise exception 'Invalid reviewed contract inputs';end if;
 for item in select value from jsonb_array_elements(p_manifest) loop
  if length(btrim(coalesce(item->>'name',''))) not between 1 and 250 or coalesce(item->>'sha256','') !~ '^[a-f0-9]{64}$'
   or jsonb_typeof(item->'pages') is distinct from 'number' or (item->>'pages')::integer not between 1 and 500 then raise exception 'Invalid document source manifest';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(p_scope) row where not coalesce(row->>'service_code','')=any(engagement.service_codes)
    or length(btrim(coalesce(row->>'notes',''))) not between 1 and 3000)
  or jsonb_array_length(p_scope)<>(select count(distinct value->>'service_code') from jsonb_array_elements(p_scope)) then raise exception 'Choose distinct enabled scope categories and reviewed requirements';end if;
 for item in select value from jsonb_array_elements(p_sov) loop
  if length(btrim(coalesce(item->>'item_number',''))) not between 1 and 50 or length(btrim(coalesce(item->>'description',''))) not between 1 and 300
    or jsonb_typeof(item->'amount_cents') is distinct from 'number' or (item->>'amount_cents')::numeric <> trunc((item->>'amount_cents')::numeric)
    or (item->>'amount_cents')::numeric not between 0 and 99999999999 then raise exception 'Use exact nonnegative itemised SOV amounts';end if;
 end loop;
 if jsonb_array_length(p_sov)<>(select count(distinct btrim(value->>'item_number')) from jsonb_array_elements(p_sov)) then raise exception 'Duplicate SOV item number';end if;
 select coalesce(sum((row->>'amount_cents')::bigint),0) into total from jsonb_array_elements(p_sov) row;
 if p_apply_sov and (p_price is null or jsonb_array_length(p_sov)=0 or total<>p_price) then raise exception 'SOV must reconcile to the reviewed contract price before import';end if;
 if p_apply_terms and (p_price is null or p_terms is null or p_retainage is null) then raise exception 'Review contract price, payment terms and retainage before applying';end if;
 select * into existing from public.rapid_contract_reviews where engagement_id=p_engagement and revision=btrim(p_revision);
 if existing.id is not null then
  if existing.source_url=p_source and existing.source_manifest=p_manifest and existing.price_cents is not distinct from p_price
   and existing.owner_terms_days is not distinct from p_terms and existing.retainage_pct is not distinct from p_retainage and existing.retainage_release_event is not distinct from p_release
   and existing.scope_notes=p_scope and existing.sov=p_sov and existing.review_note=p_note
   and existing.applied_terms=p_apply_terms and existing.applied_sov=p_apply_sov and existing.created_scope=p_create_scope then return existing.id;end if;
  raise exception 'Review revision already exists; use a new revision';
 end if;
 project_id:=engagement.project_id;
 if project_id is null and engagement.opportunity_id is not null then select o.project_id into project_id from public.bd_opportunities o where o.id=engagement.opportunity_id;end if;
 if p_apply_terms or p_apply_sov then
  if project_id is null then raise exception 'Link a project to apply owner terms or SOV';end if;
  select * into project from public.projects where id=project_id for update;
  if project.id is null then raise exception 'Linked project unavailable';end if;
  if exists(select 1 from public.billing_lines b where b.project_id=project.id) then raise exception 'Existing billing records protected; use the existing SOV review and amendment workflow';end if;
  if project.contract_value is not null and project.contract_value<>p_price/100.0 then raise exception 'Existing contract price differs; use controlled contract amendment';end if;
  if p_apply_sov and not p_apply_terms and project.contract_value is distinct from p_price/100.0 then raise exception 'Apply the matching contract terms before importing SOV';end if;
  if p_apply_terms and (project.original_contract_value is not null and project.original_contract_value<>p_price/100.0
    or project.owner_payment_terms_days is not null and project.owner_payment_terms_days<>p_terms
    or project.retainage_pct_default is not null and project.retainage_pct_default<>p_retainage and (project.contract_value is not null or project.retainage_pct_default<>10)
    or p_release is not null and project.retainage_release_event is not null and project.retainage_release_event<>p_release) then raise exception 'Existing project commercial terms differ; use controlled amendment';end if;
 end if;
 if p_create_scope and (jsonb_array_length(p_scope)=0 or exists(select 1 from public.service_package_scopes where engagement_id=p_engagement)) then raise exception 'Existing scope history protected; review a package amendment separately';end if;
 insert into public.rapid_contract_reviews(engagement_id,revision,source_url,source_manifest,price_cents,owner_terms_days,retainage_pct,retainage_release_event,scope_notes,sov,review_note,applied_project_id,applied_terms,applied_sov,created_scope,created_by)
 values(p_engagement,btrim(p_revision),p_source,p_manifest,p_price,p_terms,p_retainage,p_release,p_scope,p_sov,p_note,case when p_apply_terms or p_apply_sov then project_id end,p_apply_terms,p_apply_sov,p_create_scope,auth.uid()) returning id into review_id;
 if p_apply_terms then
  update public.projects set contract_value=p_price/100.0, original_contract_value=coalesce(original_contract_value,p_price/100.0),owner_payment_terms_days=p_terms,retainage_pct_default=p_retainage,retainage_release_event=coalesce(p_release,retainage_release_event) where id=project_id;
 end if;
 if p_apply_sov then
  insert into public.billing_lines(project_id,item_number,description,scheduled_value,sort_order,notes)
  select project_id,btrim(row->>'item_number'),btrim(row->>'description'),(row->>'amount_cents')::bigint/100.0,num::integer,'Reviewed contract intake '||review_id||'; '||p_source
  from jsonb_array_elements(p_sov) with ordinality x(row,num);
 end if;
 if p_create_scope then
  for item in select value from jsonb_array_elements(p_scope) loop
   display_name:='Contract intake '||left(p_engagement::text,8)||' - '||(item->>'service_code');
   insert into public.service_catalog_versions(operating_company,service_code,name,revision,scope,inclusions,exclusions,deliverables,evidence_url,created_by)
   values(engagement.operating_company,item->>'service_code',display_name,btrim(p_revision),item->>'notes',item->>'notes','No additional work or commercial commitment inferred from this intake.','Review the retained source requirements before delivery.',p_source,auth.uid()) returning id into module_id;
   modules:=array_append(modules,module_id);
  end loop;
  insert into public.service_package_versions(operating_company,name,revision,audience,module_ids,scope_note,created_by)
   values(engagement.operating_company,'Contract intake '||left(p_engagement::text,8),btrim(p_revision),'either',modules,p_note,auth.uid()) returning id into package_id;
  insert into public.service_package_scopes(engagement_id,package_version_id,revision,purpose,review_source,created_by)
   values(p_engagement,package_id,btrim(p_revision),'initial',p_source,auth.uid()) returning id into created_scope_id;
  update public.service_scope_work w set evidence_url=p_source,note=left(c.scope,2000)
   from public.service_catalog_versions c where w.scope_id=created_scope_id and w.module_id=c.id;
 end if;
 update public.service_engagements set scope_source=coalesce(scope_source,p_source) where id=p_engagement;
 update public.service_engagement_milestones set status='working',evidence_url=coalesce(evidence_url,p_source),note=coalesce(note,'Retained contract intake '||btrim(p_revision)||'; formal delivery authority remains subject to review.') where engagement_id=p_engagement and service_code='commercial' and status='planned';
 return review_id;
end $$;
revoke execute on function public.save_rapid_contract_review(uuid,text,text,jsonb,bigint,integer,numeric,jsonb,jsonb,text,boolean,boolean,boolean,text) from public,anon;
grant execute on function public.save_rapid_contract_review(uuid,text,text,jsonb,bigint,integer,numeric,jsonb,jsonb,text,boolean,boolean,boolean,text) to authenticated;

-- The project link is created from existing client data only. An already-linked
-- opportunity is returned instead of a duplicate, and an award is never inferred.
create function public.connect_rapid_opportunity(p_engagement uuid,p_company uuid,p_state text,p_follow_up date)
returns uuid language plpgsql security definer set search_path='' as $$
declare e public.service_engagements%rowtype;
declare p public.projects%rowtype;
declare ids uuid[];
declare result uuid;
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized';end if;
 select * into e from public.service_engagements where id=p_engagement for update;
 if e.id is null or e.engagement_type<>'rapid_precon' then raise exception 'Rapid Precon engagement required';end if;
 if e.opportunity_id is not null then return e.opportunity_id;end if;
 select * into p from public.projects where id=e.project_id for update;
 if p.id is null then raise exception 'Linked project unavailable';end if;
 select array_agg(id) into ids from public.bd_opportunities where project_id=p.id;
 if cardinality(ids)>1 then raise exception 'Multiple linked opportunities; reconcile them first';end if;
 if cardinality(ids)=1 then return ids[1];end if;
 if p_company is null or not exists(select 1 from public.bd_companies where id=p_company) or p_follow_up is null or (p_state is not null and p_state !~ '^[A-Z]{2}$') then raise exception 'Select an existing client, state and a follow-up date';end if;
 insert into public.bd_opportunities(company_id,name,state,stage,project_id,next_follow_up_date,created_by,source)
 values(p_company,p.name,p_state,'lead',p.id,p_follow_up,auth.uid(),'Linked from Rapid Precon engagement '||e.id::text) returning id into result;
 return result;
end $$;
revoke execute on function public.connect_rapid_opportunity(uuid,uuid,text,date) from public,anon;
grant execute on function public.connect_rapid_opportunity(uuid,uuid,text,date) to authenticated;

-- Publish a retained planning revision into an EMPTY PM schedule. The schedule
-- itself remains editable through the normal PM workflow; subsequent imports
-- never replace the project's tasks, dates, baselines, or progress.
create function public.publish_rapid_project_schedule(p_engagement uuid,p_schedule uuid,p_link_sov boolean default false)
returns integer language plpgsql security definer set search_path='' as $$
declare e public.service_engagements%rowtype;
declare p public.projects%rowtype;
declare s public.precon_schedule_versions%rowtype;
declare target_project uuid;
declare task_count integer;
declare existing_count integer;
declare linked_count integer;
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized';end if;
 select * into e from public.service_engagements where id=p_engagement for update;
 if e.id is null or e.engagement_type<>'rapid_precon' then raise exception 'Rapid Precon engagement required';end if;
 select * into s from public.precon_schedule_versions where id=p_schedule and engagement_id=e.id;
 if s.id is null then raise exception 'Schedule does not belong to this engagement';end if;
 target_project:=e.project_id;
 if target_project is null then select project_id into target_project from public.bd_opportunities where id=e.opportunity_id;end if;
 select * into p from public.projects where id=target_project for update;
 if p.id is null then raise exception 'Link a PM project before publishing a schedule';end if;
 task_count:=jsonb_array_length(s.tasks);
 if task_count not between 1 and 1000 or jsonb_array_length(s.forecast)<>task_count
   or task_count<>(select count(distinct row->>'code') from jsonb_array_elements(s.tasks) row)
   or task_count<>(select count(distinct row->>'code') from jsonb_array_elements(s.forecast) row) then raise exception 'Schedule activity identifiers are invalid';end if;
 select count(*),count(*) filter(where source_row_id like s.id::text||':%') into existing_count,linked_count from public.schedule_tasks where project_id=p.id;
 if existing_count>0 then
  if existing_count=task_count and linked_count=task_count then return 0;end if;
  raise exception 'Existing PM schedule protected; use the schedule review and import workflow';
 end if;
 if not public.precon_schedule_is_current(s.id,e.id) then raise exception 'Schedule sources changed; review a new revision';end if;
 if exists(select 1 from jsonb_array_elements(s.tasks) task left join jsonb_array_elements(s.forecast) forecast on forecast->>'code'=task->>'code'
  where forecast is null or (task->>'code') !~ '^[0-9]{1,9}$' or task->>'phase' not in ('precon','construction','closeout')
  or length(btrim(coalesce(task->>'label',''))) not between 1 and 240 or forecast->>'start' is null or forecast->>'finish' is null
  or (forecast->>'start')::date>(forecast->>'finish')::date or (forecast->>'duration')::integer not between 0 and 3650
  or forecast->>'duration' is null) then raise exception 'Schedule forecasts require valid matching activities';end if;
 if exists(select 1 from public.project_calendar_exceptions where project_id=p.id) then
   if p.work_week<>s.work_week or exists(select 1 from public.project_calendar_exceptions c where c.project_id=p.id and not ((c.kind='nonworking' and c.exception_date=any(s.nonworking_dates)) or (c.kind='working' and c.exception_date=any(s.recovery_dates))))
     or (select count(*) from public.project_calendar_exceptions where project_id=p.id)<>cardinality(s.nonworking_dates)+cardinality(s.recovery_dates) then raise exception 'Existing project calendar differs; reconcile before publishing';end if;
 else
   update public.projects set work_week=s.work_week where id=p.id;
   insert into public.project_calendar_exceptions(project_id,exception_date,kind,reason,created_by)
   select p.id,d,'nonworking','Reviewed Rapid Precon schedule '||s.revision,auth.uid() from unnest(s.nonworking_dates) d
   union all select p.id,d,'working','Reviewed Rapid Precon schedule '||s.revision,auth.uid() from unnest(s.recovery_dates) d;
 end if;
 insert into public.schedule_tasks(project_id,wbs_code,task_name,description,phase,status,duration_days,start_date,end_date,predecessors,is_milestone,level_code,sort_order,source_row_id,pct_complete,status_source,task_type)
 select p.id,task->>'code',task->>'label','Planning forecast from retained Rapid Precon revision '||s.revision||'; '||s.review_url||'; activity source: '||(task->>'source_url'),
  case task->>'phase' when 'precon' then 'Preconstruction' when 'construction' then 'Construction' else 'Closeout' end,'Not Started',
  (forecast->>'duration')::integer,(forecast->>'start')::date,(forecast->>'finish')::date,nullif(task->>'predecessors',''),(forecast->>'duration')::integer=0,
  1,idx::integer,s.id::text||':'||(task->>'code'),0,'manual',case when task->>'phase'='construction' then 'construction' else 'deliverable' end
 from jsonb_array_elements(s.tasks) with ordinality q(task,idx) join jsonb_array_elements(s.forecast) forecast on forecast->>'code'=task->>'code';
 if p_link_sov then
  update public.billing_lines b set linked_task_wbs_codes=(select array_agg(forecast->>'code' order by (forecast->>'code')::integer) from jsonb_array_elements(s.forecast) forecast where forecast->>'estimate_code'=b.item_number)
   where b.project_id=p.id and coalesce(cardinality(b.linked_task_wbs_codes),0)=0 and exists(select 1 from jsonb_array_elements(s.forecast) forecast where forecast->>'estimate_code'=b.item_number and nullif(forecast->>'estimate_code','') is not null);
 end if;
 return task_count;
end $$;
revoke execute on function public.publish_rapid_project_schedule(uuid,uuid,boolean) from public,anon;
grant execute on function public.publish_rapid_project_schedule(uuid,uuid,boolean) to authenticated;

-- Use the same single linked opportunity at every pre-award boundary. This
-- preserves direct opportunity-backed engagements and refuses ambiguous project links.
create function public.rapid_engagement_opportunity(p_engagement uuid) returns uuid
language sql stable security invoker set search_path='' as $$
 select coalesce(e.opportunity_id,(select case when count(*)=1 then min(o.id::text)::uuid end from public.bd_opportunities o where o.project_id=e.project_id))
 from public.service_engagements e where e.id=p_engagement
$$;
revoke execute on function public.rapid_engagement_opportunity(uuid) from public,anon;
grant execute on function public.rapid_engagement_opportunity(uuid) to authenticated;
create or replace function public.validate_financial_proposal_source()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.proposal_source_id is not null and (
   new.perspective<>'epc' or not exists(select 1 from public.bd_proposal_drafts p join public.service_engagements e on public.rapid_engagement_opportunity(e.id)=p.opportunity_id
     where p.id=new.proposal_source_id and e.id=new.engagement_id and p.status in ('approved','submitted')
      and round(p.price*100)=new.owner_budget_cents)
 ) then raise exception 'The owner SOV must reconcile to the approved proposal of this engagement.';end if;
 return new;
end
$$;
create or replace function public.freeze_preaward_handoff()
returns trigger language plpgsql set search_path='' as $$
declare eng public.service_engagements%rowtype;
declare finance public.preaward_financial_versions%rowtype;
declare pending_milestones integer;
declare pending_drawings integer;
declare pending_permits integer;
declare pending_utility integer;
declare open_risks integer;
declare proposal_ready boolean;
declare linked_opportunity uuid;
begin
  select * into eng from public.service_engagements where id=new.engagement_id;
  select * into finance from public.preaward_financial_versions where id=new.financial_version_id and engagement_id=new.engagement_id;
  if eng.id is null or finance.id is null then raise exception 'Choose a reviewed financial version for this engagement.'; end if;
  select count(*) into pending_milestones from public.service_engagement_milestones
    where engagement_id=eng.id and service_code=any(eng.service_codes) and status<>'verified';
  pending_milestones:=pending_milestones+(select count(*) from public.service_scope_work work
    join public.service_package_scopes scope on scope.id=work.scope_id
    where scope.engagement_id=eng.id and work.status<>'verified');
  select count(*) into pending_drawings from public.engineering_deliverable_revisions
    where engagement_id=eng.id and status not in ('issued','superseded');
  if eng.service_codes&&array['engineering','production'] and not exists(select 1 from public.engineering_deliverable_revisions
    where engagement_id=eng.id and status='issued' and (('engineering'=any(eng.service_codes) and stage in ('final','ifc','as_built'))
     or (not ('engineering'=any(eng.service_codes)) and stage='production'))) then pending_drawings:=pending_drawings+1; end if;
  select count(*) into pending_permits from public.service_permits where engagement_id=eng.id and status not in ('approved','closed');
  if 'permitting'=any(eng.service_codes) and not exists(select 1 from public.service_permits where engagement_id=eng.id)
    then pending_permits:=pending_permits+1; end if;
  select count(*) into pending_utility from public.service_interconnection_cases c
    join public.service_permits p on p.id=c.permit_id where p.engagement_id=eng.id and (
      not exists(select 1 from public.service_utility_events ev where ev.case_id=c.id and ev.kind='authorization')
      or exists(select 1 from public.service_utility_requirements r where r.case_id=c.id and required_for_authorization
        and not exists(select 1 from public.service_utility_events ev where ev.requirement_id=r.id and ev.kind='requirement_resolved')));
  linked_opportunity:=public.rapid_engagement_opportunity(eng.id);
  select count(*) into open_risks from public.bd_precon_records where opportunity_id=linked_opportunity
    and kind in ('risk','rfi') and status not in ('verified','resolved','superseded');
  proposal_ready:=finance.perspective='developer' or exists(select 1 from public.bd_proposal_drafts
    where opportunity_id=linked_opportunity and status in ('approved','submitted') and round(price*100)=finance.owner_budget_cents);
  -- Client snapshot stores only owner-facing construction totals and progress counts.
  new.snapshot:=jsonb_build_object('perspective',finance.perspective,'owner_budget_cents',finance.owner_budget_cents,
    'scope_status',(select coalesce(jsonb_agg(jsonb_build_object('label',m.label,'status',m.status,'due_on',m.due_on) order by m.sequence),'[]')
      from public.service_engagement_milestones m where m.engagement_id=eng.id and m.service_code=any(eng.service_codes)),
    'package_work',(select coalesce(jsonb_agg(jsonb_build_object('label',work.label,'status',work.status,'due_on',work.due_on) order by work.label),'[]')
      from public.service_scope_work work join public.service_package_scopes scope on scope.id=work.scope_id where scope.engagement_id=eng.id),
    'drawings',(select coalesce(jsonb_agg(jsonb_build_object('code',d.document_code,'title',d.title,'revision',d.revision,'stage',d.stage,'status',d.status)
      order by d.document_code,d.created_at),'[]') from public.engineering_deliverable_revisions d where d.engagement_id=eng.id and d.status<>'superseded'),
    'permits',(select coalesce(jsonb_agg(jsonb_build_object('identifier',p.identifier,'title',p.title,'status',p.status,'target_on',p.target_on)
      order by p.identifier),'[]') from public.service_permits p where p.engagement_id=eng.id),
    'utility',(select coalesce(jsonb_agg(jsonb_build_object('utility',c.utility,'application',p.identifier,'status',p.status,
      'pending_required',(select count(*) from public.service_utility_requirements r where r.case_id=c.id and r.required_for_authorization
        and not exists(select 1 from public.service_utility_events ev where ev.requirement_id=r.id and ev.kind='requirement_resolved'))) order by c.utility),'[]')
      from public.service_interconnection_cases c join public.service_permits p on p.id=c.permit_id where p.engagement_id=eng.id),
    'owner_sov',(select jsonb_agg(jsonb_build_object('label',e->>'label','period_month',e->>'period_month','owner_cents',e->'owner_cents')) from jsonb_array_elements(finance.inputs) e),
    'pending_milestones',pending_milestones,'pending_drawings',pending_drawings,'pending_permits',pending_permits,
    'pending_utility',pending_utility,'open_risks',open_risks,'proposal_ready',proposal_ready,
    'readiness',case when pending_milestones+pending_drawings+pending_permits+pending_utility+open_risks=0 and proposal_ready
      then 'reviewed_package' else 'blocked' end);
  return new;
end
$$;
create or replace function public.finalize_precon_schedule_handoff() returns trigger language plpgsql set search_path='' as $$
declare finance public.preaward_financial_versions%rowtype;
declare engagement public.service_engagements%rowtype;
declare schedule public.precon_schedule_versions%rowtype;
declare ready boolean;
begin
 select * into finance from public.preaward_financial_versions where id=new.financial_version_id;
 select * into engagement from public.service_engagements where id=new.engagement_id;
 if finance.schedule_version_id is not null then
  select * into schedule from public.precon_schedule_versions where id=finance.schedule_version_id;
  ready:=public.precon_schedule_is_current(finance.schedule_version_id,new.engagement_id);
  new.snapshot:=new.snapshot||jsonb_build_object('schedule_ready',ready,'schedule_revision',schedule.revision,'schedule',
    (select coalesce(jsonb_agg(jsonb_build_object('label',item->>'label','phase',item->>'phase','start',item->>'start','finish',item->>'finish','critical',item->'critical')),'[]') from jsonb_array_elements(schedule.forecast) item));
  if not ready then new.snapshot:=jsonb_set(new.snapshot,'{readiness}','"blocked"');end if;
 elsif engagement.engagement_type='rapid_precon' and ('sourcing'=any(engagement.service_codes) or finance.perspective='epc') then
  new.snapshot:=new.snapshot||jsonb_build_object('schedule_ready',false,'readiness','blocked');
 end if;
 if engagement.engagement_type='rapid_precon' and finance.perspective='epc' and (finance.proposal_source_id is null or not exists(select 1 from public.bd_proposal_drafts p where p.id=finance.proposal_source_id and p.opportunity_id=public.rapid_engagement_opportunity(engagement.id) and p.status in ('approved','submitted') and round(p.price*100)=finance.owner_budget_cents)) then
  new.snapshot:=new.snapshot||jsonb_build_object('proposal_ready',false,'readiness','blocked');
 end if;
 return new;
end $$;
create or replace function public.precon_schedule_sources(p_engagement uuid)
returns table(key text,label text,kind text,duration integer,start_on date,due_on date,source_url text,dependencies text[],crew_pool text,crew_count integer,fingerprint text)
language sql stable security invoker set search_path='' as $$
 with e as (select * from public.service_engagements where id=p_engagement and public.current_user_role()::text='phil'),
 opp as (select o.id from public.bd_opportunities o join e on public.rapid_engagement_opportunity(e.id)=o.id)
 select 'scope/'||w.scope_id||'/'||w.module_id,w.label,'scope',null::integer,null::date,w.due_on,coalesce(w.evidence_url,s.review_source),
 array(select 'scope/'||w.scope_id||'/'||d from unnest(w.dependency_ids) d),null::text,null::integer,md5(to_jsonb(w)::text)
 from public.service_scope_work w join public.service_package_scopes s on s.id=w.scope_id join e on e.id=s.engagement_id
 union all select 'permit/'||p.id,p.title,'permit',p.review_days+p.owner_extra_cycles*(p.review_days+p.turnaround_days),p.start_on,p.target_on,p.research_url,
 array(select 'permit/'||d.predecessor_id from public.service_permit_dependencies d where d.permit_id=p.id),null,null,md5(to_jsonb(p)::text||coalesce((select string_agg(d.predecessor_id::text,',' order by d.predecessor_id) from public.service_permit_dependencies d where d.permit_id=p.id),'')||coalesce((select public.current_utility_revision(c.id)::text from public.service_interconnection_cases c where c.permit_id=p.id),'')||coalesce((select string_agg(ev.id::text,',' order by ev.id) from public.service_utility_events ev join public.service_interconnection_cases c on c.id=ev.case_id where c.permit_id=p.id),''))
 from public.service_permits p join e on e.id=p.engagement_id
 union all select 'drawing/'||d.id,d.document_code||' '||d.title||' · '||d.revision,'drawing',basis.workdays,basis.earliest_on,d.due_on,coalesce(basis.review_url,d.source_url),array(select 'drawing/'||p from unnest(basis.predecessor_ids) p),null,null,md5(to_jsonb(d)::text||coalesce(to_jsonb(basis)::text,''))
 from public.engineering_deliverable_revisions d join e on e.id=d.engagement_id left join lateral (select * from public.engineering_work_basis b where b.deliverable_id=d.id order by b.revision desc limit 1) basis on true where d.status<>'superseded'
 union all select 'crew/'||c.id,'Crew estimate '||c.revision,'crew',c.workdays,c.schedule_start,null,c.source_url,'{}',c.crew_version_id::text,c.crew_count,md5(to_jsonb(c)::text||to_jsonb(l)::text)
 from public.crew_estimate_versions c join opp on opp.id=c.opportunity_id join public.crew_estimate_publications pub on pub.estimate_id=c.id join public.bid_sheet_lines l on l.id=c.line_id and l.carry_bidder_id=pub.bidder_id
 union all select 'quote/'||q.id,coalesce(q.snapshot#>>'{bidder,firm}','Confirmed quote')||' · '||q.confirmed_at::date,'quote',null,null,null,r.review_source,'{}',null,null,md5(to_jsonb(q)::text||to_jsonb(r)::text)
 from public.rfp_bid_versions q join opp on opp.id=q.opportunity_id join lateral (select * from public.bd_quote_vendor_reviews rev where rev.quote_version_id=q.id and rev.valid_until>=current_date order by rev.created_at desc limit 1) r on true
 union all select 'procurement/'||d.id,d.title||' · '||d.revision,'procurement',d.lead_workdays,d.earliest_on,d.needed_on,d.source_url,'{}',null,null,md5(to_jsonb(d)::text)
 from public.precon_procurement_drafts d join e on e.id=d.engagement_id where d.status='reviewed' and public.precon_quote_eligible(d.quote_version_id,d.engagement_id)
 and not exists(select 1 from public.precon_procurement_drafts later where later.engagement_id=d.engagement_id and later.package_code=d.package_code and later.revision>d.revision)
$$;
create or replace function public.precon_quote_eligible(p_quote uuid,p_engagement uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.rfp_bid_versions q join public.bd_opportunities o on o.id=q.opportunity_id join public.service_engagements e on e.id=p_engagement and public.rapid_engagement_opportunity(e.id)=o.id
 where q.id=p_quote and not exists(select 1 from public.rfp_bid_versions later where later.bidder_id=q.bidder_id and later.confirmed_at>q.confirmed_at)
 and (e.operating_company<>'AMH' or exists(select 1 from public.bd_quote_vendor_reviews r join public.bd_vendor_revisions v on v.id=r.vendor_revision_id where r.quote_version_id=q.id and r.valid_until>=current_date and r.coverage_pct>0 and v.status='reviewed' and v.operating_company=e.operating_company and v.qualification_expires_on>=current_date and not exists(select 1 from public.bd_vendor_revisions newer where newer.operating_company=v.operating_company and newer.vendor_key=v.vendor_key and (newer.created_at,newer.id)>(v.created_at,v.id)))))
$$;
