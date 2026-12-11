-- 0100: bid sheet fields the AHC leveling workbooks carry, so an imported workbook
-- re-prices to the same sell price in the platform.
--   * Summary section H: state contractor bond / tax %, prevailing wage ($) and the
--     Risk tab's price-risk escalation ($) sit beside sales tax, escalation % and allowances.
--   * Each line's "Required?" (Yes / Review / No).
--   * Bidders tab contact, email and notes.
-- Additive only. Existing rows keep their prices (new amounts default to 0).

alter table public.bid_sheets
  add column if not exists state_tax_pct numeric(5,2) not null default 0,
  add column if not exists prevailing_wage numeric(14,2) not null default 0,
  add column if not exists risk_escalation numeric(14,2) not null default 0,
  add column if not exists source_file text;

alter table public.bid_sheet_lines
  add column if not exists required text not null default 'yes';
do $$ begin
  alter table public.bid_sheet_lines
    add constraint bid_sheet_lines_required_check check (required in ('yes', 'review', 'no'));
exception when duplicate_object then null; end $$;

alter table public.bid_sheet_bidders
  add column if not exists contact text,
  add column if not exists email text,
  add column if not exists notes text;

notify pgrst, 'reload schema';
