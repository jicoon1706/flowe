-- Income split · every transaction in a bucket, and pay-cycle periods.
--
-- 1. category_groups: Skip is gone. A category is Needs, Wants or Savings
--    (an expense that is really saving, e.g. a custom "Investments"). Existing
--    Skip rows become Needs for 'health' and Wants for everything else; the
--    same in the stored history snapshots. New users also get health → Needs.
-- 2. settings: split_period_mode ('pay_cycle' default | 'calendar') and
--    split_pay_day (1–31, default 25): how the Income split groups periods.
-- 3. save_income_split_period(p_mode, p_pay_day): saves those two.
--
-- The split itself is computed in the apps (lib/splitPeriod.ts), which read
-- these tables; income_split() stays for older app builds (it counts a
-- Savings category nowhere, as it did Skip).
--
-- Idempotent. No transaction rows are touched.

-- ─── 1. Groups: needs / wants / savings ─────────────────────────────────────

alter table public.category_groups drop constraint if exists category_groups_split_group_check;

update public.category_groups
   set split_group = case when category = 'health' then 'needs' else 'wants' end,
       updated_at  = now()
 where split_group = 'skip';

alter table public.category_groups add constraint category_groups_split_group_check
  check (split_group in ('needs', 'wants', 'savings'));

comment on table public.category_groups is
  'Income split: which bucket (needs / wants / savings) each expense category counts towards. Missing = wants.';

update public.income_split_history h
   set groups = (
         select coalesce(jsonb_object_agg(k, case when v = 'skip' then case when k = 'health' then 'needs' else 'wants' end else v end), '{}'::jsonb)
           from jsonb_each_text(h.groups) as e(k, v)),
       updated_at = now()
 where exists (select 1 from jsonb_each_text(h.groups) e(k, v) where v = 'skip');

create or replace function public.seed_default_category_groups(p_user uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.category_groups (user_id, category, split_group)
  values (p_user, 'food', 'needs'),
         (p_user, 'bills', 'needs'),
         (p_user, 'transport', 'needs'),
         (p_user, 'health', 'needs'),
         (p_user, 'shopping', 'wants'),
         (p_user, 'entertainment', 'wants'),
         (p_user, 'others', 'wants')
  on conflict (user_id, category) do nothing;

  insert into public.category_groups (user_id, category, split_group)
  select distinct on (c.name) c.user_id, c.name,
         case when lower(c.name) = 'groceries' then 'needs' else 'wants' end
    from public.custom_categories c
   where c.user_id = p_user
     and c.transaction_type = 'expense'
     and lower(c.name) in ('groceries', 'leisure')
  on conflict (user_id, category) do nothing;
$$;

revoke all on function public.seed_default_category_groups(uuid) from public, anon, authenticated;

-- ─── 2. Period settings ─────────────────────────────────────────────────────

alter table public.settings
  add column if not exists split_period_mode text     not null default 'pay_cycle',
  add column if not exists split_pay_day     smallint not null default 25;

alter table public.settings drop constraint if exists settings_split_period_check;
alter table public.settings add  constraint settings_split_period_check check (
  split_period_mode in ('pay_cycle', 'calendar') and split_pay_day between 1 and 31
);

comment on column public.settings.split_period_mode is 'Income split periods: pay_cycle (salary to salary, default) or calendar (1st to last day).';
comment on column public.settings.split_pay_day     is 'Income split: usual pay day (1–31); projects a pay cycle''s start until its salary lands.';

-- ─── 3. Save them ───────────────────────────────────────────────────────────

create or replace function public.save_income_split_period(p_mode text, p_pay_day smallint)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'save_income_split_period: not signed in' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('pay_cycle', 'calendar') or p_pay_day is null or p_pay_day not between 1 and 31 then
    raise exception 'Group by is pay_cycle or calendar, and pay day is 1 to 31' using errcode = '23514';
  end if;

  insert into settings (user_id, split_period_mode, split_pay_day)
  values (v_uid, p_mode, p_pay_day)
  on conflict (user_id) do update
    set split_period_mode = excluded.split_period_mode,
        split_pay_day     = excluded.split_pay_day,
        updated_at        = now();
end;
$$;

revoke all on function public.save_income_split_period(text, smallint) from public, anon;
grant execute on function public.save_income_split_period(text, smallint) to authenticated;
