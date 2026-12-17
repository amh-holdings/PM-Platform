-- One atomic decision applies reviewed assumptions to the working estimate only.
create schema if not exists bd_commercial_private;
revoke all on schema bd_commercial_private from public;
grant usage on schema bd_commercial_private to authenticated;

create table public.bd_scenario_applications (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.bd_opportunities(id) on delete restrict,
  request_id uuid not null unique,
  basis_fingerprint text not null,
  prior_inputs jsonb not null,
  applied_inputs jsonb not null,
  review_note text not null,
  schedule_source text,
  escalation_source text,
  reviewed_by uuid not null references public.profiles(id),
  reviewed_at timestamptz not null default now()
);

create index bd_scenario_applications_history
  on public.bd_scenario_applications (opportunity_id, reviewed_at desc, id desc);
alter table public.bd_scenario_applications enable row level security;
revoke all on public.bd_scenario_applications from public, anon, authenticated;
grant select on public.bd_scenario_applications to authenticated;
create policy bd_scenario_application_read on public.bd_scenario_applications
  for select to authenticated using (public.current_user_role()::text = 'phil');
create trigger bd_scenario_application_immutable
  before update or delete on public.bd_scenario_applications
  for each row execute function public.bd_manifest_immutable();

create function public.bd_scenario_basis(p_opportunity uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with source as (
    select jsonb_build_object(
      'stage', o.stage,
      'sheet', to_jsonb(s),
      'lines', coalesce((select jsonb_agg(to_jsonb(l) order by l.id)
        from public.bid_sheet_lines l where l.sheet_id = s.id), '[]'::jsonb),
      'bidders', coalesce((select jsonb_agg(to_jsonb(v) order by v.sort, v.id)
        from public.bid_sheet_bidders v where v.sheet_id = s.id), '[]'::jsonb),
      'bids', coalesce((select jsonb_agg(to_jsonb(b) order by b.id)
        from public.bid_sheet_bids b join public.bid_sheet_lines l on l.id = b.line_id
        where l.sheet_id = s.id), '[]'::jsonb),
      'gc', coalesce((select jsonb_agg(to_jsonb(g) order by g.sort, g.id)
        from public.bid_sheet_gc_rows g where g.sheet_id = s.id), '[]'::jsonb)
    ) as basis
    from public.bid_sheets s
    join public.bd_opportunities o on o.id = s.opportunity_id
    where o.id = p_opportunity and public.current_user_role()::text = 'phil'
  )
  select basis || jsonb_build_object('fingerprint',
    encode(sha256(convert_to(basis::text, 'UTF8')), 'hex')) from source
$$;

revoke execute on function public.bd_scenario_basis(uuid) from public, anon;
grant execute on function public.bd_scenario_basis(uuid) to authenticated;

-- Pricing edits and reviewed application use the same sheet row lock. Price
-- edits that arrive during an application commit after the reviewed update.
create function bd_commercial_private.lock_scenario_sheet()
returns trigger
language plpgsql set search_path = ''
as $$
declare old_sheet uuid;
declare new_sheet uuid;
begin
  if tg_table_name = 'bid_sheet_bids' then
    if tg_op <> 'INSERT' then
      select sheet_id into old_sheet from public.bid_sheet_lines where id = old.line_id;
    end if;
    if tg_op <> 'DELETE' then
      select sheet_id into new_sheet from public.bid_sheet_lines where id = new.line_id;
    end if;
  else
    if tg_op <> 'INSERT' then old_sheet := old.sheet_id; end if;
    if tg_op <> 'DELETE' then new_sheet := new.sheet_id; end if;
  end if;
  perform id from public.bid_sheets
    where id in (old_sheet, new_sheet) order by id for no key update;
  return null;
end
$$;

revoke execute on function bd_commercial_private.lock_scenario_sheet() from public, anon, authenticated;

create trigger scenario_lock_lines after insert or update or delete on public.bid_sheet_lines
  for each row execute function bd_commercial_private.lock_scenario_sheet();
create trigger scenario_lock_bidders after insert or update or delete on public.bid_sheet_bidders
  for each row execute function bd_commercial_private.lock_scenario_sheet();
create trigger scenario_lock_bids after insert or update or delete on public.bid_sheet_bids
  for each row execute function bd_commercial_private.lock_scenario_sheet();
create trigger scenario_lock_gc after insert or update or delete on public.bid_sheet_gc_rows
  for each row execute function bd_commercial_private.lock_scenario_sheet();

create function bd_commercial_private.apply_reviewed_scenario(
  p_opportunity uuid,
  p_request uuid,
  p_fingerprint text,
  p_margin numeric,
  p_contingency numeric,
  p_weeks numeric,
  p_escalation numeric,
  p_note text,
  p_schedule_source text,
  p_escalation_source text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare sheet public.bid_sheets%rowtype;
declare existing public.bd_scenario_applications%rowtype;
declare current_basis jsonb;
declare inputs jsonb;
declare result_id uuid;
declare current_stage text;
declare actor uuid := auth.uid();
begin
  if actor is null or public.current_user_role()::text is distinct from 'phil' then
    raise exception 'Only a commercial reviewer can apply a scenario.';
  end if;
  if p_request is null or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$'
    or p_margin is null or p_margin < 0 or p_margin >= 100 or scale(p_margin) > 2
    or p_contingency is null or p_contingency < 0 or p_contingency >= 100 or scale(p_contingency) > 2
    or p_weeks is null or p_weeks not between 0 and 99999.9 or scale(p_weeks) > 1
    or p_escalation is null or p_escalation not between 0 and 999999999999.99 or scale(p_escalation) > 2
    or p_note is null or length(btrim(p_note)) not between 1 and 2000 then
    raise exception 'Review note and valid estimate assumptions are required.';
  end if;
  if (p_schedule_source is not null and
        (length(p_schedule_source) > 1000 or p_schedule_source !~* '^https?://[^[:space:]]+$'))
    or (p_escalation_source is not null and
        (length(p_escalation_source) > 1000 or p_escalation_source !~* '^https?://[^[:space:]]+$')) then
    raise exception 'Provide valid source URLs for changed schedule and escalation assumptions.';
  end if;

  inputs := jsonb_build_object('profit_pct', p_margin, 'contingency_pct', p_contingency,
    'construction_weeks', p_weeks, 'risk_escalation', p_escalation);
  select stage::text into current_stage from public.bd_opportunities where id = p_opportunity for no key update;
  select * into sheet from public.bid_sheets where opportunity_id = p_opportunity for no key update;
  if not found then raise exception 'Working estimate not found.'; end if;

  select * into existing from public.bd_scenario_applications where request_id = p_request;
  if found then
    if existing.opportunity_id = p_opportunity and existing.reviewed_by = actor
      and existing.basis_fingerprint = p_fingerprint and existing.applied_inputs = inputs
      and existing.review_note = btrim(p_note)
      and existing.schedule_source is not distinct from p_schedule_source
      and existing.escalation_source is not distinct from p_escalation_source then
      return existing.id;
    end if;
    raise exception 'This request was already used for another scenario.';
  end if;

  if current_stage is null or current_stage not in ('lead','bidding','submitted','shortlist') then
    raise exception 'Only open opportunities have a working estimate scenario.';
  end if;
  current_basis := public.bd_scenario_basis(p_opportunity);
  if current_basis->>'fingerprint' is distinct from p_fingerprint then
    raise exception 'The estimate changed. Reload and review the current pricing basis.';
  end if;
  if p_weeks <> sheet.construction_weeks and p_schedule_source is null then
    raise exception 'Link the reviewed schedule basis before changing construction duration.';
  end if;
  if p_escalation <> sheet.risk_escalation and p_escalation_source is null then
    raise exception 'Link the reviewed exposure calculation before changing the escalation allowance.';
  end if;
  if p_escalation > 0 and sheet.escalation_pct > 0 then
    raise exception 'Resolve the flat escalation rate before carrying the separate allowance.';
  end if;
  if sheet.bond_pct / 100 * (1 + (p_contingency + sheet.overhead_pct) / 100) >= (1 - p_margin / 100) then
    raise exception 'Infeasible bond and margin combination.';
  end if;
  if inputs = jsonb_build_object('profit_pct', sheet.profit_pct, 'contingency_pct', sheet.contingency_pct,
    'construction_weeks', sheet.construction_weeks, 'risk_escalation', sheet.risk_escalation) then
    raise exception 'Change an estimate assumption before applying the scenario.';
  end if;

  update public.bid_sheets
  set profit_pct = p_margin, contingency_pct = p_contingency,
      construction_weeks = p_weeks, risk_escalation = p_escalation
  where id = sheet.id;

  insert into public.bd_scenario_applications (
    opportunity_id, request_id, basis_fingerprint, prior_inputs, applied_inputs, review_note,
    schedule_source, escalation_source, reviewed_by
  ) values (
    p_opportunity, p_request, p_fingerprint,
    jsonb_build_object('profit_pct', sheet.profit_pct, 'contingency_pct', sheet.contingency_pct,
      'construction_weeks', sheet.construction_weeks, 'risk_escalation', sheet.risk_escalation),
    inputs, btrim(p_note), p_schedule_source, p_escalation_source, actor
  ) returning id into result_id;
  return result_id;
end
$$;

revoke execute on function bd_commercial_private.apply_reviewed_scenario(
  uuid,uuid,text,numeric,numeric,numeric,numeric,text,text,text) from public, anon;
grant execute on function bd_commercial_private.apply_reviewed_scenario(
  uuid,uuid,text,numeric,numeric,numeric,numeric,text,text,text) to authenticated;

create function public.apply_bd_reviewed_scenario(
  p_opportunity uuid, p_request uuid, p_fingerprint text,
  p_margin numeric, p_contingency numeric, p_weeks numeric, p_escalation numeric,
  p_note text, p_schedule_source text, p_escalation_source text
)
returns uuid
language sql security invoker set search_path = ''
as $$
  select bd_commercial_private.apply_reviewed_scenario(
    p_opportunity, p_request, p_fingerprint, p_margin, p_contingency,
    p_weeks, p_escalation, p_note, p_schedule_source, p_escalation_source
  )
$$;
revoke execute on function public.apply_bd_reviewed_scenario(
  uuid,uuid,text,numeric,numeric,numeric,numeric,text,text,text) from public, anon;
grant execute on function public.apply_bd_reviewed_scenario(
  uuid,uuid,text,numeric,numeric,numeric,numeric,text,text,text) to authenticated;
