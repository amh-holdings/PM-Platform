-- Bid leveling on the bid sheet (0099). 2026-12-15.
--
-- AHC subcontracts every scope, so the price is the subs you would actually sign, not
-- the low number on each line from whoever was cheapest there.
--
--   * Each bidder's price on a line says what it covers: included, excluded (AHC levels
--     it with a plug, its own number for the missing scope) or carried in another line.
--   * A section can carry one bidder: every line in it takes that bidder's leveled price.
--   * A line can carry one bidder of its own (a fence-only sub, an equipment vendor).
--   * Each bidder keeps their exclusions / qualifications and a link to their proposal.
--
-- Additive only. Existing prices read as "included" and no section carries a bidder,
-- so every sheet prices exactly as before until someone picks a bidder.
--
-- Apply via Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to re-run.

alter table public.bid_sheet_bids
  add column if not exists scope text not null default 'included',
  add column if not exists plug numeric(14,2);
do $$ begin
  alter table public.bid_sheet_bids
    add constraint bid_sheet_bids_scope_check check (scope in ('included', 'excluded', 'elsewhere'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.bid_sheet_bids
    add constraint bid_sheet_bids_plug_check check (plug is null or plug >= 0);
exception when duplicate_object then null; end $$;

alter table public.bid_sheet_bidders
  add column if not exists carried boolean not null default false,
  add column if not exists exclusions text,
  add column if not exists proposal_url text;
-- One carried bidder per section of a sheet.
create unique index if not exists bid_sheet_bidders_one_carried
  on public.bid_sheet_bidders (sheet_id, section) where carried;

alter table public.bid_sheet_lines
  add column if not exists carry_bidder_id uuid references public.bid_sheet_bidders(id) on delete set null;

notify pgrst, 'reload schema';
