-- Link a reviewed EPC SOV to the immutable approved owner proposal when available.
alter table public.preaward_financial_versions add column proposal_source_id uuid references public.bd_proposal_drafts(id) on delete restrict;
grant insert(proposal_source_id) on public.preaward_financial_versions to authenticated;
create function public.validate_financial_proposal_source()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.proposal_source_id is not null and (
   new.perspective<>'epc' or not exists(select 1 from public.bd_proposal_drafts p join public.service_engagements e on e.opportunity_id=p.opportunity_id
     where p.id=new.proposal_source_id and e.id=new.engagement_id and p.status in ('approved','submitted')
      and round(p.price*100)=new.owner_budget_cents)
 ) then raise exception 'The owner SOV must reconcile to the approved proposal of this engagement.';end if;
 return new;
end
$$;
create trigger validate_financial_proposal_source before insert on public.preaward_financial_versions
 for each row execute function public.validate_financial_proposal_source();
