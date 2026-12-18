-- Rapid AMH sites use the internal reviewer role already required by engagements.
-- Prevent broader legacy BD/project grants from indirectly revealing those sites.
-- AHC and the pre-existing six engagement types retain their original policies.
create function bd_commercial_private.can_access_rapid_opportunity(p_opportunity uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (
   public.current_user_role()::text='phil' or p_opportunity is null or not exists(
     select 1 from public.service_engagements e
     left join public.bd_opportunities o on o.id=p_opportunity
     where e.operating_company='AMH' and e.engagement_type='rapid_precon'
       and (e.opportunity_id=p_opportunity or (o.project_id is not null and e.project_id=o.project_id))
   )
 )
$$;
revoke execute on function bd_commercial_private.can_access_rapid_opportunity(uuid) from public,anon;
grant execute on function bd_commercial_private.can_access_rapid_opportunity(uuid) to authenticated;
create function public.can_access_rapid_opportunity(p_opportunity uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select bd_commercial_private.can_access_rapid_opportunity(p_opportunity)
$$;
revoke execute on function public.can_access_rapid_opportunity(uuid) from public,anon;
grant execute on function public.can_access_rapid_opportunity(uuid) to authenticated;

create function bd_commercial_private.can_access_rapid_project(p_project uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (
  public.current_user_role()::text='phil' or p_project is null or not exists(
   select 1 from public.service_engagements e left join public.bd_opportunities o on o.id=e.opportunity_id
   where e.operating_company='AMH' and e.engagement_type='rapid_precon' and (e.project_id=p_project or o.project_id=p_project)
  )
 )
$$;
revoke execute on function bd_commercial_private.can_access_rapid_project(uuid) from public,anon;
grant execute on function bd_commercial_private.can_access_rapid_project(uuid) to authenticated;
create function public.can_access_rapid_project(p_project uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select bd_commercial_private.can_access_rapid_project(p_project)
$$;
revoke execute on function public.can_access_rapid_project(uuid) from public,anon;
grant execute on function public.can_access_rapid_project(uuid) to authenticated;

do $$ declare item record; begin
 -- These legacy tables have a direct opportunity/project link. Restrictive
 -- policies preserve existing allow/deny policies on all ordinary records.
 for item in select c.table_name from information_schema.columns c
   join pg_class pc on pc.oid=to_regclass(format('public.%I',c.table_name))
   where c.table_schema='public' and c.column_name='opportunity_id' and c.udt_name='uuid'
     and pc.relkind in ('r','p') and pc.relrowsecurity
 loop
  execute format('create policy rapid_opportunity_internal on public.%I as restrictive for all to authenticated using(public.can_access_rapid_opportunity(opportunity_id)) with check(public.can_access_rapid_opportunity(opportunity_id))',item.table_name);
 end loop;
 for item in select c.table_name from information_schema.columns c
   join pg_class pc on pc.oid=to_regclass(format('public.%I',c.table_name))
   where c.table_schema='public' and c.column_name='project_id' and c.udt_name='uuid'
     and pc.relkind in ('r','p') and pc.relrowsecurity
 loop
  execute format('create policy rapid_project_internal on public.%I as restrictive for all to authenticated using(public.can_access_rapid_project(project_id)) with check(public.can_access_rapid_project(project_id))',item.table_name);
 end loop;
end $$;
create policy rapid_opportunity_parent_internal on public.bd_opportunities as restrictive for all to authenticated
 using(public.can_access_rapid_opportunity(id)) with check(public.can_access_rapid_opportunity(id));
create policy rapid_project_parent_internal on public.projects as restrictive for all to authenticated
 using(public.can_access_rapid_project(id)) with check(public.can_access_rapid_project(id));

-- Resolve indirect descendants through a fixed internal relation lookup so existing
-- AHC child-table privileges do not become dependent on a new parent SELECT grant.
create function bd_commercial_private.can_access_rapid_child(p_kind text,p_parent uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare opportunity uuid;
declare project uuid;
begin
 if auth.uid() is null then return false;end if;
 case p_kind
  when 'bd_bid' then select opportunity_id into opportunity from public.bd_bids where id=p_parent;
  when 'sheet' then select opportunity_id into opportunity from public.bid_sheets where id=p_parent;
  when 'sheet_line' then select s.opportunity_id into opportunity from public.bid_sheet_lines l join public.bid_sheets s on s.id=l.sheet_id where l.id=p_parent;
  when 'rfp_round' then select opportunity_id,project_id into opportunity,project from public.rfp_rounds where id=p_parent;
  when 'rfp_bidder' then select r.opportunity_id,r.project_id into opportunity,project from public.rfp_bidders b join public.rfp_rounds r on r.id=b.round_id where b.id=p_parent;
  when 'takeoff_source' then select opportunity_id into opportunity from public.takeoff_sources where id=p_parent;
  when 'takeoff_layer' then select s.opportunity_id into opportunity from public.takeoff_layers l join public.takeoff_sources s on s.id=l.source_id where l.id=p_parent;
  else return false;
 end case;
 return bd_commercial_private.can_access_rapid_opportunity(opportunity) and bd_commercial_private.can_access_rapid_project(project);
end
$$;
revoke execute on function bd_commercial_private.can_access_rapid_child(text,uuid) from public,anon;
grant execute on function bd_commercial_private.can_access_rapid_child(text,uuid) to authenticated;
create function public.can_access_rapid_child(p_kind text,p_parent uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select bd_commercial_private.can_access_rapid_child(p_kind,p_parent)
$$;
revoke execute on function public.can_access_rapid_child(text,uuid) from public,anon;
grant execute on function public.can_access_rapid_child(text,uuid) to authenticated;

do $$ declare item record; begin
 for item in select * from (values
   ('bd_bid_cost_lines','public.can_access_rapid_child(''bd_bid'',bid_id)'),
   ('bid_sheet_lines','public.can_access_rapid_child(''sheet'',sheet_id)'),
   ('bid_sheet_bidders','public.can_access_rapid_child(''sheet'',sheet_id)'),
   ('bid_sheet_bids','public.can_access_rapid_child(''sheet_line'',line_id)'),
   ('bid_sheet_gc_rows','public.can_access_rapid_child(''sheet'',sheet_id)'),
   ('bd_quote_imports','public.can_access_rapid_child(''sheet'',sheet_id)'),
   ('rfp_bidders','public.can_access_rapid_child(''rfp_round'',round_id)'),
   ('rfp_bid_lines','public.can_access_rapid_child(''rfp_bidder'',bidder_id)'),
   ('rfp_bidder_docs','public.can_access_rapid_child(''rfp_bidder'',bidder_id)'),
   ('rfp_round_packages','public.can_access_rapid_child(''rfp_round'',round_id)'),
   ('rfp_round_cost_codes','public.can_access_rapid_child(''rfp_round'',round_id)'),
   ('takeoff_layers','public.can_access_rapid_child(''takeoff_source'',source_id)'),
   ('takeoff_features','public.can_access_rapid_child(''takeoff_layer'',layer_id)')
 ) list(table_name,predicate)
 loop
  if exists(select 1 from pg_class where oid=to_regclass(format('public.%I',item.table_name)) and relrowsecurity) then
   execute format('create policy rapid_visible_parent on public.%I as restrictive for all to authenticated using(%s) with check(%s)',item.table_name,item.predicate,item.predicate);
  end if;
 end loop;
end $$;

create policy rapid_takeoff_object_internal on storage.objects as restrictive for all to authenticated
 using(bucket_id<>'takeoff-files' or case when split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then public.can_access_rapid_opportunity(split_part(name,'/',1)::uuid) else false end)
 with check(bucket_id<>'takeoff-files' or case when split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then public.can_access_rapid_opportunity(split_part(name,'/',1)::uuid) else false end);
-- Existing project-document paths include legacy non-UUID prefixes. Preserve their
-- original policies while restricting the standard UUID project path.
create policy rapid_project_document_internal on storage.objects as restrictive for all to authenticated
 using(bucket_id<>'project-documents' or case when split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then public.can_access_rapid_project(split_part(name,'/',1)::uuid) else true end)
 with check(bucket_id<>'project-documents' or case when split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then public.can_access_rapid_project(split_part(name,'/',1)::uuid) else true end);
