-- 0105: Subcontracts that are pay-when-paid.
--
-- The cash flow releases sub retainage at the contract's release event and
-- the owner's retainage on Net terms after it, so the tail of the job shows a
-- month where you have paid subs their retainage and not yet been paid yours.
-- Under pay-when-paid subcontracts that month does not exist: the subs'
-- retainage goes out when the owner's comes in. This flag says which.
--
-- Sussex CSG 1's subcontracts are pay-when-paid (Phil, 2026-12-15).
--
-- Until this runs the projection reads the flag as false, which is the
-- behaviour from before it existed.
--
-- Apply via the Supabase SQL Editor (project sksfyygufnnbzrmneccx). Safe to
-- run more than once.

alter table public.projects
  add column if not exists sub_pay_when_paid boolean not null default false;

comment on column public.projects.sub_pay_when_paid is
  'True when the subcontracts are pay-when-paid: the cash flow releases sub retainage in the month the owner''s retainage is received, not at the release event.';

update public.projects
  set sub_pay_when_paid = true
  where id = '39154377-bd1a-48ea-acdc-5d9b568863c9';
