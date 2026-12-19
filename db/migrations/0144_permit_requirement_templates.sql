create table public.service_requirement_templates (
 id uuid primary key default gen_random_uuid(),
 operating_company text not null check(operating_company in ('AHC','AMH')),
 kind text not null check(kind in ('jurisdiction','utility')),
 authority text not null check(length(btrim(authority)) between 1 and 150),
 revision text not null check(length(btrim(revision)) between 1 and 50),
 applicability text not null check(length(btrim(applicability)) between 1 and 1500),
 source_url text not null check(source_url ~* '^https?://[^[:space:]]+$'),
 verified_on date not null check(verified_on<=current_date),
 expires_on date not null check(expires_on>=verified_on),
 items jsonb not null check(jsonb_typeof(items)='array' and jsonb_array_length(items) between 1 and 50),
 created_by uuid not null default auth.uid() references public.profiles(id),
 created_at timestamptz not null default now(),
 unique(operating_company,kind,authority,revision)
);
create function public.validate_requirement_template()
returns trigger language plpgsql set search_path='' as $$
declare entry record;
begin
 for entry in select * from jsonb_to_recordset(new.items) as x(title text,kind text,required boolean,responsible_party text) loop
  if length(btrim(coalesce(entry.title,''))) not between 1 and 160 or entry.required is null
   or coalesce(entry.kind,'') not in ('checklist','feasibility_study','impact_study','facilities_study','upgrade','agreement','condition','other')
   or (new.kind='jurisdiction' and entry.kind<>'checklist')
   or (entry.kind<>'checklist' and length(btrim(coalesce(entry.responsible_party,''))) not between 1 and 150)
   then raise exception 'Enter complete, applicable checklist or utility requirement definitions.';end if;
 end loop;
 return new;
end
$$;
create trigger requirement_template_validate before insert on public.service_requirement_templates for each row execute function public.validate_requirement_template();
create trigger requirement_template_immutable before update or delete on public.service_requirement_templates for each row execute function public.bd_manifest_immutable();
create table public.service_requirement_template_applications (
 template_id uuid not null references public.service_requirement_templates(id) on delete restrict,
 permit_id uuid not null references public.service_permits(id) on delete restrict,
 applied_by uuid not null references public.profiles(id),
 applied_at timestamptz not null default now(),
 primary key(template_id,permit_id)
);
create trigger requirement_application_immutable before update or delete on public.service_requirement_template_applications for each row execute function public.bd_manifest_immutable();
alter table public.service_requirement_templates enable row level security;
alter table public.service_requirement_template_applications enable row level security;
revoke all on public.service_requirement_templates,public.service_requirement_template_applications from public,anon,authenticated;
grant select on public.service_requirement_templates,public.service_requirement_template_applications to authenticated;
grant insert(operating_company,kind,authority,revision,applicability,source_url,verified_on,expires_on,items)
 on public.service_requirement_templates to authenticated;
create policy requirement_template_internal on public.service_requirement_templates for all to authenticated
 using(public.current_user_role()::text='phil') with check(public.current_user_role()::text='phil' and auth.uid()=created_by);
create policy requirement_application_internal on public.service_requirement_template_applications for select to authenticated
 using(public.current_user_role()::text='phil');

create function bd_commercial_private.apply_requirement_template(p_template uuid,p_permit uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare template public.service_requirement_templates%rowtype;
declare permit public.service_permits%rowtype;
declare utility public.service_interconnection_cases%rowtype;
declare company text;
declare entry record;
begin
 if auth.uid() is null or public.current_user_role()::text is distinct from 'phil' then raise exception 'Not authorized.';end if;
 select * into template from public.service_requirement_templates where id=p_template;
 select * into permit from public.service_permits where id=p_permit for update;
 select operating_company into company from public.service_engagements where id=permit.engagement_id;
 select * into utility from public.service_interconnection_cases where permit_id=permit.id;
 if template.id is null or permit.id is null or template.operating_company is distinct from company then raise exception 'Template must belong to the same operating company.';end if;
 if exists(select 1 from public.service_requirement_template_applications where template_id=p_template and permit_id=p_permit) then return p_permit;end if;
 if permit.status<>'research' or template.expires_on<current_date
   or (template.kind='jurisdiction' and lower(btrim(template.authority))<>lower(btrim(permit.jurisdiction)))
   or (template.kind='utility' and (utility.id is null or lower(btrim(template.authority))<>lower(btrim(utility.utility))))
   then raise exception 'Apply a current template matching the research-stage jurisdiction or utility.';end if;
 for entry in select * from jsonb_to_recordset(template.items) as x(title text,kind text,required boolean,responsible_party text) loop
  if entry.kind='checklist' then
   insert into public.service_permit_checklist(permit_id,title,required,created_by)
    values(permit.id,entry.title,entry.required,auth.uid()) on conflict(permit_id,title) do nothing;
  else
   insert into public.service_utility_requirements(case_id,kind,title,responsible_party,source_url,required_for_authorization,created_by)
    values(utility.id,entry.kind,entry.title,entry.responsible_party,template.source_url,entry.required,auth.uid()) on conflict(case_id,title) do nothing;
  end if;
 end loop;
 insert into public.service_requirement_template_applications(template_id,permit_id,applied_by) values(template.id,permit.id,auth.uid());
 return permit.id;
end
$$;
revoke execute on function bd_commercial_private.apply_requirement_template(uuid,uuid) from public,anon;
grant execute on function bd_commercial_private.apply_requirement_template(uuid,uuid) to authenticated;
create function public.apply_requirement_template(p_template uuid,p_permit uuid)
returns uuid language sql security invoker set search_path='' as $$
 select bd_commercial_private.apply_requirement_template(p_template,p_permit)
$$;
revoke execute on function public.apply_requirement_template(uuid,uuid) from public,anon;
grant execute on function public.apply_requirement_template(uuid,uuid) to authenticated;
