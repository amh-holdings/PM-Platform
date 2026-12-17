-- Map a reviewed row to the verified rate library without copying its source archive.
alter table public.bd_reference_rates
  add column master_archive_id uuid references public.bd_master_history_imports(id) on delete restrict,
  add column master_bid_row integer,
  add column mapping_evidence jsonb,
  add constraint bd_reference_master_identity check (
    (master_archive_id is null and master_bid_row is null and mapping_evidence is null) or
    (master_archive_id is not null and master_bid_row is not null and master_bid_row >= 2
      and mapping_evidence is not null and jsonb_typeof(mapping_evidence) = 'object')
  ),
  add constraint bd_reference_master_line_once unique (master_archive_id, master_bid_row);

create function public.bd_verified_rate_basis(p_basis text)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(length(btrim(p_basis)) > 0 and
    p_basis !~* '(^|[^[:alnum:]])(unknown|unverified|tbd|pending|unspecified|unconfirmed|missing)([^[:alnum:]]|$)'
    and lower(btrim(p_basis)) not in ('n/a','na','none','-','?'), false)
$$;

alter table public.bd_reference_rates
  add constraint bd_rate_eligible_evidence check (
    not in_stats or (public.bd_verified_rate_basis(wage_basis) and public.bd_verified_rate_basis(scope)
      and length(btrim(firm)) > 0 and length(btrim(source_project)) > 0
      and length(btrim(source_ref)) > 0 and source_url ~* '^https?://[^[:space:]]+$'
      and scale_quantity::text not in ('NaN','Infinity','-Infinity')
      and amount::text not in ('NaN','Infinity','-Infinity'))
  ) not valid;

create function public.bd_validate_archived_rate_mapping()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare workbook jsonb;
declare cells jsonb;
declare source jsonb;
declare source_date date;
declare evidence_key text;
begin
  if new.master_archive_id is null then return new; end if;
  if new.master_bid_row is null or new.master_bid_row < 2 then raise exception 'Choose an archived bid line.'; end if;
  select source_sheets->'Bid Lines' into workbook from public.bd_master_history_imports
    where id = new.master_archive_id;
  cells := workbook->(new.master_bid_row - 1);
  if cells is null or jsonb_typeof(cells) <> 'array' then raise exception 'Archived bid line not found.'; end if;

  select jsonb_object_agg(btrim(h.title), cells->(h.position::integer - 1))
    into source from jsonb_array_elements_text(workbook->0) with ordinality as h(title, position)
    where nullif(btrim(h.title), '') is not null;
  source_date := case jsonb_typeof(source->'Bid Date')
    when 'number' then date '1899-12-30' + (source->>'Bid Date')::integer
    else (source->>'Bid Date')::date end;
  if new.state is distinct from btrim(source->>'State')
    or new.firm is distinct from btrim(source->>'Sub / Supplier')
    or new.source_project is distinct from btrim(source->>'Project')
    or new.amount is distinct from (source->>'Price ($)')::numeric
    or new.bid_date is distinct from source_date then
    raise exception 'Keep the archived bidder, project, state, price and bid date.';
  end if;

  foreach evidence_key in array array['wage','scope','scale'] loop
    if coalesce(new.mapping_evidence->>evidence_key, '') !~* '^https?://[^[:space:]]+$' then
      raise exception 'Link the wage, scope and scale evidence before verifying an archive mapping.';
    end if;
  end loop;
  if not public.bd_verified_rate_basis(new.wage_basis) or not public.bd_verified_rate_basis(new.scope) then
    raise exception 'The wage basis and mapped scope must be verified.';
  end if;
  if new.in_stats and btrim(source->>'In Stats') is distinct from 'Yes' then
    raise exception 'The original workbook excluded this source line from statistical carry.';
  end if;
  return new;
end
$$;

create trigger bd_reference_archived_mapping_validation
  before insert or update of in_stats on public.bd_reference_rates
  for each row execute function public.bd_validate_archived_rate_mapping();
