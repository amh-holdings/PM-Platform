-- Apply the existing Rapid AMH project boundary to legacy indirect records
-- and photo objects after conversion. Preserve the existing AHC role policies.
create function bd_commercial_private.can_access_rapid_related_project(p_relation text,p_id uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare project uuid;
declare entry record;
begin
 if auth.uid() is null then return false; end if;
 if p_id is null then return true; end if;
 if p_relation=any(array['billing_lines','pay_applications','procurement_orders',
  'change_orders','cm_daily_logs','commodities','cost_codes','dprs','inspections',
  'project_deliverables','project_documents','project_equipment','project_submittals',
  'schedule_tasks','sub_pay_apps','sub_sov_lines','subcontractors','wbs_sov']) then
  execute format('select project_id from public.%I where id=$1',p_relation) into project using p_id;
  return bd_commercial_private.can_access_rapid_project(project);
 elsif p_relation='procurement_order_lines' then
  select o.project_id into project from public.procurement_order_lines l
    join public.procurement_orders o on o.id=l.procurement_order_id where l.id=p_id;
  return bd_commercial_private.can_access_rapid_project(project);
 elsif p_relation='billing_entries' then
  select billing_line_id,pay_application_id,source_procurement_order_id into entry
   from public.billing_entries where id=p_id;
  if not found then return true;end if;
  return bd_commercial_private.can_access_rapid_related_project('billing_lines',entry.billing_line_id)
   and bd_commercial_private.can_access_rapid_related_project('pay_applications',entry.pay_application_id)
   and bd_commercial_private.can_access_rapid_related_project('procurement_orders',entry.source_procurement_order_id);
 end if;
 return false;
end $$;
revoke execute on function bd_commercial_private.can_access_rapid_related_project(text,uuid) from public,anon;
grant execute on function bd_commercial_private.can_access_rapid_related_project(text,uuid) to authenticated;
create function public.can_access_rapid_related_project(p_relation text,p_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select bd_commercial_private.can_access_rapid_related_project(p_relation,p_id)
$$;
revoke execute on function public.can_access_rapid_related_project(text,uuid) from public,anon;
grant execute on function public.can_access_rapid_related_project(text,uuid) to authenticated;

do $$ declare item record; begin
 for item in select * from (values
 ('billing_entries','billing_lines','billing_line_id'),
 ('billing_entries','pay_applications','pay_application_id'),
 ('billing_entries','procurement_orders','source_procurement_order_id'),
 ('pay_application_lines','billing_lines','billing_line_id'),
 ('pay_application_lines','pay_applications','pay_application_id'),
 ('procurement_order_billing_allocations','billing_lines','billing_line_id'),
 ('procurement_order_billing_allocations','procurement_orders','procurement_order_id'),
 ('billing_entry_po_amounts','billing_entries','billing_entry_id'),
 ('billing_entry_po_amounts','procurement_orders','procurement_order_id'),
 ('billing_entry_po_items','billing_entries','billing_entry_id'),
 ('billing_entry_po_items','procurement_orders','procurement_order_id'),
 ('billing_entry_po_items','procurement_order_lines','procurement_order_line_id'),
 ('procurement_order_lines','procurement_orders','procurement_order_id'),
 ('procurement_payments','procurement_orders','procurement_order_id'),
 ('procurement_payments','procurement_order_lines','procurement_order_line_id'),
 ('change_order_events','change_orders','change_order_id'),
 ('cm_daily_log_photos','cm_daily_logs','cm_daily_log_id'),
 ('commodity_task_links','commodities','commodity_id'),
 ('commodity_task_links','schedule_tasks','schedule_task_id'),
 ('cost_forecasts','cost_codes','cost_code_id'),
 ('rfp_round_cost_codes','cost_codes','cost_code_id'),
 ('dpr_delays','dprs','dpr_id'),
 ('dpr_delays','schedule_tasks','impacted_schedule_task_id'),
 ('dpr_deliveries','dprs','dpr_id'),
 ('dpr_deliveries','procurement_orders','procurement_order_id'),
 ('dpr_equipment','dprs','dpr_id'),
 ('dpr_equipment','project_equipment','equipment_id'),
 ('dpr_manpower','dprs','dpr_id'),
 ('dpr_manpower','subcontractors','subcontractor_id'),
 ('dpr_quantities','dprs','dpr_id'),
 ('dpr_quantities','wbs_sov','wbs_sov_id'),
 ('dpr_task_updates','dprs','dpr_id'),
 ('dpr_task_updates','schedule_tasks','schedule_task_id'),
 ('inspection_photos','inspections','inspection_id'),
 ('project_deliverable_revisions','project_deliverables','deliverable_id'),
 ('project_deliverable_revisions','project_documents','document_id'),
 ('project_deliverable_revisions','project_submittals','submittal_id'),
 ('sub_pay_app_checks','sub_pay_apps','sub_pay_app_id'),
 ('sub_pay_app_lines','sub_pay_apps','sub_pay_app_id'),
 ('sub_pay_app_lines','sub_sov_lines','sub_sov_line_id')
 ) list(child,parent,column_name)
 loop
  if exists(select 1 from pg_class where oid=to_regclass(format('public.%I',item.child)) and relrowsecurity) then
   execute format('create policy %I on public.%I as restrictive for all to authenticated using(public.can_access_rapid_related_project(%L,%I)) with check(public.can_access_rapid_related_project(%L,%I))',
    'rapid_related_'||item.column_name,item.child,item.parent,item.column_name,item.parent,item.column_name);
  end if;
 end loop;
 if exists(select 1 from pg_class where oid=to_regclass('public.bid_sheet_events') and relrowsecurity) then
  execute 'create policy rapid_sheet_event_internal on public.bid_sheet_events as restrictive for all to authenticated using(public.can_access_rapid_child(''sheet'',sheet_id)) with check(public.can_access_rapid_child(''sheet'',sheet_id))';
 end if;
end $$;

-- All existing production DPR and inspection photo paths start with a project UUID.
create policy rapid_project_photo_internal on storage.objects as restrictive for all to authenticated
 using(bucket_id not in ('dpr-photos','inspection-photos') or case
  when split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then public.can_access_rapid_project(split_part(name,'/',1)::uuid) else false end)
 with check(bucket_id not in ('dpr-photos','inspection-photos') or case
  when split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then public.can_access_rapid_project(split_part(name,'/',1)::uuid) else false end);

-- The legacy equipment RPC runs as its owner, so it must check the same project boundary.
create or replace function public.retire_project_equipment(p_equipment_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_role text:=public.current_user_role();
declare v_sub uuid;
declare v_project uuid;
declare v_rows integer;
begin
 if auth.uid() is null then raise exception 'Not authorized' using errcode='insufficient_privilege';end if;
 select subcontractor_id,project_id into v_sub,v_project from public.project_equipment where id=p_equipment_id;
 if v_sub is null or not public.can_access_rapid_project(v_project) then
  raise exception 'That equipment no longer exists or is unavailable' using errcode='no_data_found';
 end if;
 if v_role in ('phil','zarina','ahc_super') then null;
 elsif v_role in ('sub_pm','sub_foreman') and v_sub=public.current_user_subcontractor() then null;
 else raise exception 'You cannot change this crew''s equipment list' using errcode='insufficient_privilege';end if;
 update public.project_equipment set active=false where id=p_equipment_id and active;
 get diagnostics v_rows=row_count;
 return v_rows>0;
end $$;
revoke execute on function public.retire_project_equipment(uuid) from public,anon;
grant execute on function public.retire_project_equipment(uuid) to authenticated;
