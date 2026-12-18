-- Explicitly carry a published crew candidate on its own line. This review is distinct
-- from publication, so an existing subcontractor carry is preserved until instructed.
create function public.select_reviewed_crew_carry(p_estimate uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare estimate public.crew_estimate_versions%rowtype;
declare sheet public.bid_sheets%rowtype;
declare line public.bid_sheet_lines%rowtype;
declare crew public.crew_assembly_versions%rowtype;
declare candidate uuid;
declare stage text;
declare company text;
begin
  if public.current_user_role()::text is distinct from 'phil' or auth.uid() is null then raise exception 'Not authorized.'; end if;
  select * into estimate from public.crew_estimate_versions where id=p_estimate;
  select bidder_id into candidate from public.crew_estimate_publications where estimate_id=p_estimate;
  if estimate.id is null or candidate is null then raise exception 'Publish the reviewed estimate before carrying.'; end if;
  select o.stage::text into stage from public.bd_opportunities o where o.id=estimate.opportunity_id for no key update;
  select * into sheet from public.bid_sheets where opportunity_id=estimate.opportunity_id for no key update;
  select * into line from public.bid_sheet_lines where id=estimate.line_id and sheet_id=sheet.id for no key update;
  select * into crew from public.crew_assembly_versions where id=estimate.crew_version_id;
  select coalesce((select e.operating_company from public.service_engagements e
    where e.opportunity_id=o.id or (o.project_id is not null and e.project_id=o.project_id)
    order by (e.operating_company='AMH') desc limit 1),'AHC') into company
  from public.bd_opportunities o where o.id=estimate.opportunity_id;
  if company is distinct from crew.operating_company then raise exception 'Crew company no longer matches the opportunity.'; end if;
  if stage is null or stage not in ('lead','bidding','submitted','shortlist') or line.id is null or line.qty is distinct from estimate.total_quantity
    or lower(btrim(line.uom))<>lower(btrim(crew.unit)) then raise exception 'The working estimate changed. Review a new candidate.'; end if;
  if not exists(select 1 from public.bid_sheet_bids where line_id=line.id and bidder_id=candidate
    and scope='included' and amount=estimate.direct_cents::numeric/100) then
    raise exception 'Published candidate changed. Review the estimate before carrying.';
  end if;
  update public.bid_sheet_lines set carry_bidder_id=candidate,carry=null,
    install=case when estimate.self_quantity=estimate.total_quantity then 'self' else 'sub' end where id=line.id;
  return candidate;
end
$$;
revoke execute on function public.select_reviewed_crew_carry(uuid) from public,anon;
grant execute on function public.select_reviewed_crew_carry(uuid) to authenticated;

create function public.reserve_crew_candidate_name()
returns trigger language plpgsql set search_path='' as $$
begin
  if current_user='authenticated' and new.name ~* '^crew scenario[[:space:]]*-' then
    raise exception 'Publish a reviewed crew scenario through its workspace.';
  end if;
  return new;
end
$$;
create trigger reserve_crew_candidate_name before insert or update of name on public.bid_sheet_bidders
  for each row execute function public.reserve_crew_candidate_name();

create function public.protect_published_crew_candidate()
returns trigger language plpgsql security definer set search_path='' as $$
declare candidate uuid;
begin
  if tg_table_name='bid_sheet_bidders' then candidate:=old.id;
  else candidate:=old.bidder_id; end if;
  if exists(select 1 from public.crew_estimate_publications where bidder_id=candidate) then
    raise exception 'Published crew costs are immutable. Publish a new reviewed revision.';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end
$$;
revoke execute on function public.protect_published_crew_candidate() from public,anon,authenticated;
create trigger protect_published_crew_bidder before update or delete on public.bid_sheet_bidders
  for each row execute function public.protect_published_crew_candidate();
create trigger protect_published_crew_bid before update or delete on public.bid_sheet_bids
  for each row execute function public.protect_published_crew_candidate();

create or replace function public.validate_rate_company_approval()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if public.current_user_role()::text is distinct from 'phil' or auth.uid() is null then raise exception 'Not authorized.'; end if;
  perform id from public.bd_reference_rates where id=new.rate_id for no key update;
  if not found or exists(select 1 from public.bd_rate_company_approvals
    where rate_id=new.rate_id and source_company<>new.source_company) then
    raise exception 'Preserve the documented ownership of the original observation.';
  end if;
  return new;
end
$$;
revoke execute on function public.validate_rate_company_approval() from public,anon,authenticated;

-- Retain the existing private-schema boundary for privileged implementation functions.
alter function public.publish_crew_estimate(uuid) set schema bd_commercial_private;
create function public.publish_crew_estimate(p_estimate uuid) returns uuid
language sql security invoker set search_path='' as $$
  select bd_commercial_private.publish_crew_estimate(p_estimate)
$$;
revoke execute on function public.publish_crew_estimate(uuid) from public,anon;
grant execute on function public.publish_crew_estimate(uuid) to authenticated;
alter function public.select_reviewed_crew_carry(uuid) set schema bd_commercial_private;
create function public.select_reviewed_crew_carry(p_estimate uuid) returns uuid
language sql security invoker set search_path='' as $$
  select bd_commercial_private.select_reviewed_crew_carry(p_estimate)
$$;
revoke execute on function public.select_reviewed_crew_carry(uuid) from public,anon;
grant execute on function public.select_reviewed_crew_carry(uuid) to authenticated;
alter function public.apply_utility_forecast(uuid) set schema bd_commercial_private;
create function public.apply_utility_forecast(p_event uuid) returns uuid
language sql security invoker set search_path='' as $$
  select bd_commercial_private.apply_utility_forecast(p_event)
$$;
revoke execute on function public.apply_utility_forecast(uuid) from public,anon;
grant execute on function public.apply_utility_forecast(uuid) to authenticated;
alter function public.validate_retainer_usage() set schema bd_commercial_private;
alter function public.protect_published_crew_candidate() set schema bd_commercial_private;
alter function public.validate_rate_company_approval() set schema bd_commercial_private;
