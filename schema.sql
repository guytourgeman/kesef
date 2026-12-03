-- Run once in Supabase: SQL Editor > New query > paste > Run
create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  area text not null check (area in ('personal','business','income')),
  category text not null,
  description text not null default '',
  amount numeric not null check (amount >= 0),
  currency text not null default 'EUR',
  recurring_id uuid,
  source text,
  created_at timestamptz default now()
);
create unique index if not exists transactions_recurring_once on transactions (recurring_id, date) where recurring_id is not null;
create index if not exists transactions_user_date on transactions (user_id, date desc);

create table if not exists recurring (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  area text not null,
  category text not null,
  description text not null default '',
  amount numeric not null,
  currency text not null default 'EUR',
  freq text not null check (freq in ('monthly','yearly')),
  day int not null check (day between 1 and 28),
  month int check (month between 1 and 12),
  start_date date not null default current_date,
  active boolean not null default true,
  created_at timestamptz default now()
);

create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  kind text not null check (kind in ('bank','trading','cash','other')),
  currency text not null default 'EUR',
  balance numeric not null default 0,
  updated_at timestamptz default now()
);

create table if not exists metals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  metal text not null check (metal in ('gold','silver')),
  name text not null default '',
  count numeric not null default 0,
  oz_each numeric not null default 1
);

create table if not exists expected (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  amount numeric not null,
  currency text not null default 'EUR',
  expected_date date,
  received boolean not null default false
);

create table if not exists settings (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  food_budget numeric default 250,
  data jsonb default '{}'::jsonb
);

do $$
declare t text;
begin
  foreach t in array array['transactions','recurring','accounts','metals','expected','settings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists own_rows on %I', t);
    execute format('create policy own_rows on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

grant usage on schema public to authenticated;
grant select, insert, update, delete on transactions, recurring, accounts, metals, expected, settings to authenticated;
