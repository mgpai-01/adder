-- Supply prices with a start date (Production Grid → Supplies → Edit prices).
-- A supply's cost on a day is the newest row starting on or before that day;
-- before its first row, the built-in price in lib/data.ts applies. Starts
-- are always a Monday, so a week has one price. Changing a price "2 weeks
-- back" adds a row starting that Monday: older weeks keep what they had.
-- Written and read only by the server (admins), so row level security is on
-- with no policies.
--
-- Run once in Supabase → SQL Editor.

create table if not exists public.supply_prices (
  supply_type_id text not null,
  effective_from date not null,
  unit_cost numeric(10, 2) not null check (unit_cost >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (supply_type_id, effective_from)
);

alter table public.supply_prices enable row level security;
