-- Record the selected awarded bid and all supporting records at transfer.
-- The buy-side estimate and the signed sell-side contract are distinct.
create table if not exists public.bd_project_handoffs (
  project_id uuid primary key references public.projects(id) on delete cascade,
  opportunity_id uuid not null unique references public.bd_opportunities(id) on delete restrict,
  awarded_bid_id uuid references public.bd_bids(id) on delete set null,
  proposal_draft_id uuid references public.bd_proposal_drafts(id) on delete set null,
  package jsonb not null,
  budget_applied_at timestamptz,
  milestones_applied_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.bd_project_handoffs enable row level security;
drop policy if exists bd_project_handoffs_read on public.bd_project_handoffs;
create policy bd_project_handoffs_read on public.bd_project_handoffs for select to authenticated
 using(public.current_user_role()='phil');

create or replace function public.transfer_bd_project_with_handoff(
  p_opp_id uuid,p_name text,p_client text,p_contract numeric,p_mw numeric,p_zip text,p_ntp date,p_cod date,p_bid_id uuid
) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare o public.bd_opportunities%rowtype; b public.bd_bids%rowtype; d public.bd_proposal_drafts%rowtype; v_project uuid; v_package jsonb;
begin
 if auth.uid() is null or coalesce(public.current_user_role()::text,'')<>'phil' then raise exception 'Not authorized'; end if;
 select * into o from public.bd_opportunities where id=p_opp_id for update;
 if not found or o.stage<>'won' then raise exception 'A won opportunity is required'; end if;
 if o.project_id is not null then return o.project_id; end if;
 if p_contract is null or p_contract<=0 then raise exception 'Enter the executed contract amount'; end if;
 if p_bid_id is not null then
   select * into b from public.bd_bids where id=p_bid_id and opportunity_id=o.id;
   if not found then raise exception 'Awarded bid is not on this opportunity'; end if;
   select * into d from public.bd_proposal_drafts where submitted_bid_id=b.id and opportunity_id=o.id and status='submitted';
 end if;
 v_package:=jsonb_build_object(
   'opportunity',to_jsonb(o),'awarded_bid',case when b.id is null then null else to_jsonb(b) end,
   'approved_proposal',case when d.id is null then null else to_jsonb(d) end,
   'executed_contract_value',p_contract,
   'bid_breakdown',(select coalesce(jsonb_agg(to_jsonb(l) order by l.source_row),'[]'::jsonb) from public.bd_bid_cost_lines l where l.bid_id=b.id),
   'registers',(select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at),'[]'::jsonb) from public.bd_precon_records r where r.opportunity_id=o.id),
   'tasks',(select coalesce(jsonb_agg(to_jsonb(t) order by t.due_date),'[]'::jsonb) from public.bd_precon_tasks t where t.opportunity_id=o.id),
   'rounds',(select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at),'[]'::jsonb) from public.rfp_rounds r where r.opportunity_id=o.id),
   'quote_imports',(select coalesce(jsonb_agg(to_jsonb(q) order by q.imported_at),'[]'::jsonb) from public.bd_quote_imports q join public.bid_sheets s on s.id=q.sheet_id where s.opportunity_id=o.id)
 );
 v_project:=public.transfer_bd_project(p_opp_id,p_name,p_client,p_contract,p_mw,p_zip,p_ntp,p_cod);
 insert into public.bd_project_handoffs(project_id,opportunity_id,awarded_bid_id,proposal_draft_id,package)
 values(v_project,o.id,b.id,d.id,v_package);
 return v_project;
end $$;
revoke all on function public.transfer_bd_project_with_handoff(uuid,text,text,numeric,numeric,text,date,date,uuid) from public,anon;
grant execute on function public.transfer_bd_project_with_handoff(uuid,text,text,numeric,numeric,text,date,date,uuid) to authenticated;
-- The old function is an implementation detail once the new handoff route exists.
revoke execute on function public.transfer_bd_project(uuid,text,text,numeric,numeric,text,date,date) from authenticated;

-- Financial baseline source: frozen buy-side amounts, not the bid's sell
-- breakdown. Use reviewed explicit chart-of-accounts codes; never guess them.
create or replace function public.bd_handoff_budget_rows(p_rollup jsonb)
returns table(key text,label text,category text,amount numeric) language sql immutable set search_path=public,pg_temp as $$
 select v.key,v.label,v.category,round(coalesce(v.raw,0),2)
 from (values
   ('A','General conditions','General Conditions',(p_rollup#>>'{sections,A}')::numeric),
   ('B','Engineering','Engineering',(p_rollup#>>'{sections,B}')::numeric),
   ('C','Civil','Site Work',(p_rollup#>>'{sections,C}')::numeric),
   ('D','Equipment','Procurement',(p_rollup#>>'{sections,D}')::numeric),
   ('E','Mechanical','Mechanical',(p_rollup#>>'{sections,E}')::numeric),
   ('F','Electrical','Electrical',(p_rollup#>>'{sections,F}')::numeric),
   ('G','Commissioning','Electrical',(p_rollup#>>'{sections,G}')::numeric),
   ('insurance','Insurance','Milestone',(p_rollup->>'insurance')::numeric),
   ('bond','Bond','Milestone',(p_rollup->>'bond')::numeric),
   ('prevailingWage','Prevailing wage allowance','General Conditions',(p_rollup->>'prevailingWage')::numeric),
   ('salesTax','Sales tax','Procurement',(p_rollup->>'salesTax')::numeric),
   ('stateTax','State contractor tax','General Conditions',(p_rollup->>'stateTax')::numeric),
   ('escalation','Escalation allowance','General Conditions',(p_rollup->>'escalation')::numeric),
   ('allowances','Other allowances','General Conditions',(p_rollup->>'allowances')::numeric),
   ('contingency','Contingency reserve','General Conditions',(p_rollup->>'contingency')::numeric),
   ('overhead','Overhead','General Conditions',(p_rollup->>'overhead')::numeric)
 ) v(key,label,category,raw)
 where coalesce(v.raw,0)<>0
$$;
create or replace function public.apply_bd_handoff_budget(p_project_id uuid,p_mapping jsonb)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare h public.bd_project_handoffs%rowtype; r jsonb; v_count integer; v_total numeric; v_target numeric;
begin
 if auth.uid() is null or coalesce(public.current_user_role()::text,'')<>'phil' then raise exception 'Not authorized'; end if;
 select * into h from public.bd_project_handoffs where project_id=p_project_id for update;
 if not found or h.proposal_draft_id is null then raise exception 'A frozen awarded proposal is required'; end if;
 if h.budget_applied_at is not null then return 0; end if;
 if exists(select 1 from public.cost_codes where project_id=p_project_id) then raise exception 'Existing cost codes must be reconciled manually; this import never overwrites a project budget'; end if;
 r:=h.package#>'{approved_proposal,snapshot,rollup}';
 if r is null or jsonb_typeof(r)<>'object' or r->>'sell' is null or r->>'profit' is null then raise exception 'Frozen buy-side rollup missing'; end if;
 v_target:=round((r->>'sell')::numeric-(r->>'profit')::numeric,2);
 select count(*),coalesce(sum(amount),0) into v_count,v_total from public.bd_handoff_budget_rows(r);
 if v_count=0 or v_target<=0 or abs(v_target-v_total)>0.10 then raise exception 'Frozen budget does not reconcile'; end if;
 if exists(select 1 from public.bd_handoff_budget_rows(r) where amount<0) then raise exception 'Negative cost bucket requires manual review'; end if;
 if jsonb_typeof(p_mapping)<>'object' or (select count(*) from jsonb_each_text(p_mapping))<>v_count
 or exists(select 1 from public.bd_handoff_budget_rows(r) x where nullif(btrim(p_mapping->>x.key),'') is null) then raise exception 'Map every nonzero budget bucket'; end if;
 if (select count(distinct lower(btrim(value))) from jsonb_each_text(p_mapping))<>v_count then raise exception 'Cost codes must be unique'; end if;
 insert into public.cost_codes(project_id,code,name,category,estimated_cost,actual_cost,is_change_order,description,sort_order)
 select p_project_id,btrim(p_mapping->>x.key),x.label,x.category,x.amount+case when row_number() over(order by x.amount desc,x.key)=1 then v_target-v_total else 0 end,
  0,false,'Approved preconstruction handoff (buy-side; excludes profit)',row_number() over(order by x.key)::integer*100
 from public.bd_handoff_budget_rows(r) x;
 update public.bd_project_handoffs set budget_applied_at=now() where project_id=p_project_id;
 return v_count;
end $$;
revoke all on function public.apply_bd_handoff_budget(uuid,jsonb) from public,anon;
grant execute on function public.apply_bd_handoff_budget(uuid,jsonb) to authenticated;

-- Copy explicitly selected planned milestones as internal planning dates, not
-- owner-approved contractual constraints or a complete logic-linked CPM.
create or replace function public.apply_bd_handoff_milestones(p_project_id uuid,p_mapping jsonb)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare h public.bd_project_handoffs%rowtype; v_count integer;
begin
 if auth.uid() is null or coalesce(public.current_user_role()::text,'')<>'phil' then raise exception 'Not authorized'; end if;
 select * into h from public.bd_project_handoffs where project_id=p_project_id for update;
 if not found then raise exception 'Handoff missing'; end if;
 if h.milestones_applied_at is not null then return 0; end if;
 if exists(select 1 from public.schedule_tasks where project_id=p_project_id) then raise exception 'Existing schedule must be reconciled manually'; end if;
 if jsonb_typeof(p_mapping)<>'object' then raise exception 'Select milestone codes'; end if;
 select count(*) into v_count from jsonb_each_text(p_mapping);
 if v_count=0 then raise exception 'Select at least one milestone'; end if;
 if exists(select 1 from jsonb_each_text(p_mapping) m where m.value is null or m.value !~ '^[0-9]+$' or not exists(
   select 1 from jsonb_array_elements(h.package->'registers') x where x->>'id'=m.key and x->>'kind'='milestone' and x->>'status'<>'complete' and x->>'due_date' is not null
 )) or (select count(distinct value) from jsonb_each_text(p_mapping))<>v_count then raise exception 'Use distinct top-level numeric WBS codes for planned milestones'; end if;
 insert into public.schedule_tasks(project_id,wbs_code,task_name,description,start_date,end_date,duration_days,is_milestone,is_internal,status,pct_complete,level_code,sort_order)
 select p_project_id,m.value,x->>'title','Preconstruction planned milestone; review logic and contract baseline',(x->>'due_date')::date,(x->>'due_date')::date,0,true,true,'Not Started',0,1,
 row_number() over(order by (x->>'due_date')::date,m.value)::integer*100
 from jsonb_array_elements(h.package->'registers') x join jsonb_each_text(p_mapping) m on x->>'id'=m.key;
 update public.bd_project_handoffs set milestones_applied_at=now() where project_id=p_project_id;
 return v_count;
end $$;
revoke all on function public.apply_bd_handoff_milestones(uuid,jsonb) from public,anon;
grant execute on function public.apply_bd_handoff_milestones(uuid,jsonb) to authenticated;
