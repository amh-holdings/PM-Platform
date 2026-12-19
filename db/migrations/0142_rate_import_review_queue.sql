-- Preserve mixed source rows in a private review queue. Approval publishes one independently
-- validated observation and company-use permission in a single transaction.
create table public.bd_rate_review_batches (
 id uuid primary key default gen_random_uuid(),
 operating_company text not null check(operating_company in ('AHC','AMH')),
 filename text not null check(length(btrim(filename)) between 1 and 180),
 sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
 source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
 report jsonb not null check(jsonb_typeof(report)='object'),
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 unique(operating_company,sha256)
);
create table public.bd_rate_review_rows (
 id uuid primary key default gen_random_uuid(),
 batch_id uuid not null references public.bd_rate_review_batches(id) on delete restrict,
 row_number integer not null check(row_number>=2),
 raw_values jsonb not null check(jsonb_typeof(raw_values)='array'),
 normalized jsonb check(normalized is null or jsonb_typeof(normalized)='object'),
 issues text[] not null default '{}',
 unique(batch_id,row_number),
 check((normalized is null)=(cardinality(issues)>0))
);
create table public.bd_rate_review_approvals (
 row_id uuid primary key references public.bd_rate_review_rows(id) on delete restrict,
 rate_id uuid not null unique references public.bd_reference_rates(id) on delete restrict,
 review_source text not null check(review_source ~* '^https?://[^[:space:]]+$'),
 reviewed_by uuid not null references public.profiles(id),
 reviewed_at timestamptz not null default now()
);
do $$ declare t text; begin
 foreach t in array array['bd_rate_review_batches','bd_rate_review_rows','bd_rate_review_approvals'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy rate_queue_internal on public.%I for select to authenticated using(public.current_user_role()::text=''phil'')',t);
  execute format('create trigger rate_queue_immutable before update or delete on public.%I for each row execute function public.bd_manifest_immutable()',t);
 end loop;
end $$;

create function bd_commercial_private.stage_rate_review(p_company text,p_filename text,p_sha text,p_source text,p_report jsonb,p_rows jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
declare entry record;
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 1000 then raise exception 'Use 1 to 1,000 source rows.';end if;
 select id into result from public.bd_rate_review_batches where operating_company=p_company and sha256=p_sha;
 if found then return result;end if;
 insert into public.bd_rate_review_batches(operating_company,filename,sha256,source_url,report,created_by)
 values(p_company,p_filename,p_sha,p_source,p_report,auth.uid())
 on conflict(operating_company,sha256) do nothing returning id into result;
 if result is null then
  select id into result from public.bd_rate_review_batches where operating_company=p_company and sha256=p_sha;
  return result;
 end if;
 for entry in select * from jsonb_to_recordset(p_rows) as x(row_number integer,raw_values jsonb,normalized jsonb,issues text[]) loop
  insert into public.bd_rate_review_rows(batch_id,row_number,raw_values,normalized,issues)
  values(result,entry.row_number,entry.raw_values,entry.normalized,entry.issues);
 end loop;
 return result;
end
$$;
revoke execute on function bd_commercial_private.stage_rate_review(text,text,text,text,jsonb,jsonb) from public,anon;
grant execute on function bd_commercial_private.stage_rate_review(text,text,text,text,jsonb,jsonb) to authenticated;
create function public.stage_rate_review(p_company text,p_filename text,p_sha text,p_source text,p_report jsonb,p_rows jsonb)
returns uuid language sql security invoker set search_path='' as $$
 select bd_commercial_private.stage_rate_review(p_company,p_filename,p_sha,p_source,p_report,p_rows)
$$;
revoke execute on function public.stage_rate_review(text,text,text,text,jsonb,jsonb) from public,anon;
grant execute on function public.stage_rate_review(text,text,text,text,jsonb,jsonb) to authenticated;

create function bd_commercial_private.approve_rate_review(p_row uuid,p_source text,p_applicability text,p_expiry date)
returns uuid language plpgsql security definer set search_path='' as $$
declare row public.bd_rate_review_rows%rowtype;
declare batch public.bd_rate_review_batches%rowtype;
declare normalized public.bd_reference_rates%rowtype;
declare result uuid;
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.';end if;
 select * into row from public.bd_rate_review_rows where id=p_row for update;
 if row.id is null or row.normalized is null or cardinality(row.issues)>0 then raise exception 'Quarantined rows require correction and re-import before approval.';end if;
 select rate_id into result from public.bd_rate_review_approvals where row_id=p_row;
 if found then return result;end if;
 select * into batch from public.bd_rate_review_batches where id=row.batch_id;
 normalized:=jsonb_populate_record(null::public.bd_reference_rates,row.normalized);
 if not public.bd_verified_rate_basis(normalized.wage_basis) or not public.bd_verified_rate_basis(normalized.scope)
   or normalized.bid_date>current_date or normalized.bid_date is null
   or nullif(btrim(normalized.firm),'') is null or nullif(btrim(normalized.source_project),'') is null
   or nullif(btrim(normalized.source_ref),'') is null or coalesce(normalized.source_url,'') !~* '^https?://[^[:space:]]+$'
   or normalized.amount is null or normalized.amount::text in ('NaN','Infinity','-Infinity')
   or normalized.scale_quantity is null or normalized.scale_quantity::text in ('NaN','Infinity','-Infinity')
   or normalized.in_stats is null then raise exception 'Source row lacks verified wage, scope, scale, date or price evidence.';end if;
 insert into public.bd_reference_rates(state,line_code,scope,firm,source_project,bid_date,scale_basis,scale_quantity,amount,
   wage_basis,source_url,source_ref,in_stats,notes,created_by)
 values(normalized.state,normalized.line_code,normalized.scope,normalized.firm,normalized.source_project,normalized.bid_date,
   normalized.scale_basis,normalized.scale_quantity,normalized.amount,normalized.wage_basis,normalized.source_url,normalized.source_ref,
   normalized.in_stats,normalized.notes,auth.uid()) returning id into result;
 insert into public.bd_rate_company_approvals(rate_id,source_company,eligible_company,permission_url,applicability,reviewed_on,expires_on,created_by)
 values(result,batch.operating_company,batch.operating_company,p_source,p_applicability,current_date,p_expiry,auth.uid());
 insert into public.bd_rate_review_approvals(row_id,rate_id,review_source,reviewed_by) values(row.id,result,p_source,auth.uid());
 return result;
end
$$;
revoke execute on function bd_commercial_private.approve_rate_review(uuid,text,text,date) from public,anon;
grant execute on function bd_commercial_private.approve_rate_review(uuid,text,text,date) to authenticated;
create function public.approve_rate_review(p_row uuid,p_source text,p_applicability text,p_expiry date)
returns uuid language sql security invoker set search_path='' as $$
 select bd_commercial_private.approve_rate_review(p_row,p_source,p_applicability,p_expiry)
$$;
revoke execute on function public.approve_rate_review(uuid,text,text,date) from public,anon;
grant execute on function public.approve_rate_review(uuid,text,text,date) to authenticated;
