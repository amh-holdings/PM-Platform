-- Isolated integration test fixture. Never use for a live database.
create role anon; create role authenticated;
create schema auth;
create schema storage;
grant usage on schema storage to authenticated;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,unique(bucket_id,name));
alter table storage.objects enable row level security;
grant select,insert,delete on storage.objects to authenticated;
grant usage on schema auth to authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
create function public.current_user_role() returns text language sql stable as $$select current_setting('test.role',true)$$;
create table public.profiles(id uuid primary key);
create table public.projects(id uuid primary key default gen_random_uuid(),name text not null,client text,status text,contract_value numeric,dc_capacity_mw numeric,zip_code text,ntp_date date,cod_date date);
alter table public.projects add column original_contract_value numeric, add column owner_payment_terms_days integer, add column retainage_pct_default numeric default 10, add column retainage_release_event text, add column work_week smallint not null default 5;
create table public.project_calendar_exceptions(id uuid primary key default gen_random_uuid(),project_id uuid references public.projects(id),exception_date date not null,kind text not null check(kind in ('working','nonworking')),reason text,created_by uuid references public.profiles(id),unique(project_id,exception_date));
create table public.billing_lines(id uuid primary key default gen_random_uuid(),project_id uuid not null references public.projects(id),item_number text not null,description text not null,scheduled_value numeric(14,2) default 0,sort_order integer,notes text,linked_task_wbs_codes text[],unique(project_id,item_number));
create table public.bd_companies(id uuid primary key default gen_random_uuid(),name text,relationship_stage text default 'qualified',next_touch_date date);
create table public.bd_owners(id uuid primary key default gen_random_uuid(),name text);
create table public.bd_opportunities(id uuid primary key default gen_random_uuid(),company_id uuid not null references public.bd_companies(id),name text,state text,stage text default 'lead',project_id uuid references public.projects(id),next_follow_up_date date,expected_decision_date date, created_by uuid, source text);
create table public.bd_bids(id uuid primary key default gen_random_uuid(),opportunity_id uuid not null references public.bd_opportunities(id),revision_type text,submitted_on date,price numeric,margin_pct numeric,equipment_basis text,exclusions text,proposal_url text,notes text,created_by uuid);
create table public.bd_bid_cost_lines(id uuid primary key default gen_random_uuid(),bid_id uuid not null references public.bd_bids(id),category text,label text,amount numeric,source_file text,source_row integer);
create table public.bd_activities(id uuid primary key default gen_random_uuid(),company_id uuid,opportunity_id uuid,activity_type text,occurred_on date,notes text,logged_by uuid);
create table public.bid_sheets(id uuid primary key default gen_random_uuid(),company_id uuid not null,opportunity_id uuid not null unique references public.bd_opportunities(id));
create table public.bid_sheet_lines(id uuid primary key default gen_random_uuid(),sheet_id uuid not null references public.bid_sheets(id),section text not null,code text,qty numeric,uom text,carry_bidder_id uuid,carry text,install text default 'sub');
create table public.bid_sheet_bidders(id uuid primary key default gen_random_uuid(),company_id uuid not null,sheet_id uuid not null references public.bid_sheets(id),section text not null,name text not null,status text,sort integer,contact text,email text,notes text);
create table public.bid_sheet_bids(id uuid primary key default gen_random_uuid(),company_id uuid not null,line_id uuid not null references public.bid_sheet_lines(id),bidder_id uuid not null references public.bid_sheet_bidders(id),amount numeric not null check(amount>=0),scope text,unique(line_id,bidder_id));
alter table public.bid_sheets
  add column construction_weeks numeric(6,1) not null default 16,
  add column profit_pct numeric(5,2) not null default 8,
  add column contingency_pct numeric(5,2) not null default 5,
  add column overhead_pct numeric(5,2) not null default 0,
  add column bond_pct numeric(5,2) not null default 2,
  add column escalation_pct numeric(5,2) not null default 0,
  add column risk_escalation numeric(14,2) not null default 0;
create table public.bid_sheet_gc_rows (
  id uuid primary key default gen_random_uuid(),
  sheet_id uuid not null references public.bid_sheets(id),
  sort integer not null default 0
);
grant select on public.bd_opportunities, public.bid_sheets, public.bid_sheet_lines,
  public.bid_sheet_bidders, public.bid_sheet_bids, public.bid_sheet_gc_rows to authenticated;
create table public.rfp_rounds(id uuid primary key default gen_random_uuid(),opportunity_id uuid references public.bd_opportunities(id),project_id uuid references public.projects(id),label text,created_at timestamptz default now());
create table public.rfp_round_packages(id uuid primary key default gen_random_uuid(),round_id uuid not null references public.rfp_rounds(id),package text not null,unique(round_id,package));
create table public.rfp_bidders(id uuid primary key default gen_random_uuid(),round_id uuid not null references public.rfp_rounds(id),firm text,package text,status text,lines_confirmed_at timestamptz,contact_name text,contact_email text,source_file_name text,printed_total numeric,extracted_at timestamptz,extraction_notes text,defects text[] default '{}',wage_basis text,bond_treatment text,notes text,updated_at timestamptz default now());
create table public.rfp_bid_lines(id uuid primary key default gen_random_uuid(),bidder_id uuid not null references public.rfp_bidders(id),package text,description text not null,quantity numeric,unit text,amount numeric,source_ref text,sort_order integer);
create table public.cost_codes(id uuid primary key default gen_random_uuid(),project_id uuid references public.projects(id),code text not null,name text,category text,estimated_cost numeric,actual_cost numeric,is_change_order boolean,description text,sort_order integer,unique(project_id,code));
create table public.schedule_tasks(id uuid primary key default gen_random_uuid(),project_id uuid references public.projects(id),wbs_code text,task_name text,description text,start_date date,end_date date,duration_days integer,is_milestone boolean,is_internal boolean,status text,pct_complete numeric,level_code integer,sort_order integer,unique(project_id,wbs_code));
alter table public.schedule_tasks add column phase text, add column predecessors text, add column source_row_id text, add column status_source text, add column task_type text;
create table public.procurement_orders (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  vendor_name text not null,
  description text,
  total_value numeric(14,2),
  status text,
  signed_at timestamptz,
  notes text
);
create table public.procurement_order_lines (
  id uuid primary key default gen_random_uuid(),
  procurement_order_id uuid not null references public.procurement_orders(id) on delete cascade,
  line_no integer, sort_order integer, description text, extended_price numeric(14,2)
);
create function public.bd_touch_updated_at() returns trigger language plpgsql as $$begin new.updated_at=now();return new;end$$;
create trigger rfp_bidders_touch before update on public.rfp_bidders for each row execute function public.bd_touch_updated_at();

create table public.takeoff_sources(id uuid primary key default gen_random_uuid(),opportunity_id uuid references public.bd_opportunities(id));
create table public.takeoff_layers(id uuid primary key default gen_random_uuid(),source_id uuid references public.takeoff_sources(id));
create table public.takeoff_items(id uuid primary key default gen_random_uuid(),opportunity_id uuid not null references public.bd_opportunities(id),label text,quantity numeric,unit text not null,is_pay_item boolean not null default true,updated_at timestamptz not null default now());

-- Base platform grants needed by the invoker-authorized portfolio reporting function.
grant select on public.projects,public.cost_codes,public.schedule_tasks to authenticated;

create table public.rfis(id uuid primary key default gen_random_uuid(),project_id uuid not null references public.projects(id));
create table public.project_submittals(id uuid primary key default gen_random_uuid(),project_id uuid not null references public.projects(id));
create table public.change_orders(id uuid primary key default gen_random_uuid(),project_id uuid not null references public.projects(id));
grant select on public.rfis,public.project_submittals,public.change_orders to authenticated;

do $$ declare t text;begin
 foreach t in array array['bd_opportunities','projects','bd_bids','bd_bid_cost_lines','bid_sheets','bid_sheet_lines','bid_sheet_bidders','bid_sheet_bids','bid_sheet_gc_rows','rfp_rounds','rfp_bidders','rfp_bid_lines','takeoff_sources','takeoff_layers','takeoff_items'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy fixture_legacy_read on public.%I for select to authenticated using(public.current_user_role() in (''phil'',''bd'',''zarina''))',t);
 end loop;
end $$;
insert into storage.buckets(id,name,public) values('takeoff-files','takeoff-files',false),('project-documents','project-documents',false);
create policy fixture_legacy_storage on storage.objects for all to authenticated
 using(bucket_id in ('takeoff-files','project-documents') and public.current_user_role() in ('phil','bd','zarina'))
 with check(bucket_id in ('takeoff-files','project-documents') and public.current_user_role() in ('phil','bd','zarina'));

-- Legacy project paths included in the controlled release security audit.
create function public.current_user_subcontractor() returns uuid language sql stable as $$select nullif(current_setting('test.subcontractor',true),'')::uuid$$;
create table public.project_equipment(id uuid primary key,project_id uuid not null references public.projects(id),subcontractor_id uuid not null,active boolean not null default true);
alter table public.project_equipment enable row level security;
alter table public.procurement_orders enable row level security;
alter table public.procurement_order_lines enable row level security;
grant select on public.project_equipment,public.procurement_orders,public.procurement_order_lines to authenticated;
create policy fixture_equipment_read on public.project_equipment for select to authenticated using(public.current_user_role() in ('phil','zarina'));
create policy fixture_order_read on public.procurement_orders for select to authenticated using(public.current_user_role() in ('phil','zarina'));
create policy fixture_order_line_read on public.procurement_order_lines for select to authenticated using(public.current_user_role() in ('phil','zarina'));
insert into storage.buckets(id,name,public) values('dpr-photos','dpr-photos',false),('inspection-photos','inspection-photos',false);
create policy fixture_photo_storage on storage.objects for all to authenticated
 using(bucket_id in ('dpr-photos','inspection-photos') and public.current_user_role() in ('phil','zarina'))
 with check(bucket_id in ('dpr-photos','inspection-photos') and public.current_user_role() in ('phil','zarina'));
