-- Phase 2: schema for the SMC paper-trading scanner.
-- No email/alert table: in-app alerts are driven by signals.alert_read_at (unread = null).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- signals
create table if not exists public.signals (
  id               uuid primary key default gen_random_uuid(),
  symbol           text        not null,
  timeframe        text        not null default '15m',
  dir              smallint    not null check (dir in (1, -1)),         -- 1 long, -1 short
  signal_time      timestamptz not null,                                -- open time of the signal candle (st.t)
  candle_index     integer,                                             -- st.i at detection (debug only)
  entry            numeric     not null,                                -- en
  stop_loss        numeric     not null,                                -- sl
  take_profit      numeric     not null,                                -- tp
  stop_dist        numeric     not null,                                -- sd
  rr               numeric     not null,
  setup_type       text        not null,                                -- type: FVG | OB
  grade            text        not null check (grade in ('A+', 'A', 'B')),
  score            integer     not null,
  level_name       text        not null,                                -- lv
  level_price      numeric     not null,                                -- lp
  target_name      text        not null,                                -- tg
  killzone         text        not null default '',                     -- kz
  why              jsonb       not null default '[]'::jsonb,
  status           text        not null default 'pending'
                   check (status in ('pending', 'open', 'win', 'loss', 'timeout', 'cancel')),
  filled_at        timestamptz,
  exit_time        timestamptz,
  r_multiple       numeric,                                             -- r (net of fee)
  fee_r            numeric,                                             -- fee in R
  fee_pct          numeric     not null default 0.12,
  max_fee_r        numeric     not null default 0.3,
  alert_read_at    timestamptz,                                         -- null = unread in the bell
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint signals_symbol_time_uniq unique (symbol, signal_time, dir)
);

-- at most one active (pending/open) signal per symbol
create unique index if not exists signals_one_active_per_symbol
  on public.signals (symbol) where status in ('pending', 'open');
create index if not exists signals_status_idx   on public.signals (status);
create index if not exists signals_time_idx     on public.signals (signal_time desc);
create index if not exists signals_symbol_time  on public.signals (symbol, signal_time desc);
create index if not exists signals_unread_idx   on public.signals (created_at desc) where alert_read_at is null;

-- ---------------------------------------------------------------- trades (manual log)
create table if not exists public.trades (
  id           uuid primary key default gen_random_uuid(),
  signal_id    uuid references public.signals (id) on delete set null,
  symbol       text        not null,
  dir          smallint    not null check (dir in (1, -1)),
  entry        numeric     not null,
  stop_loss    numeric     not null,
  take_profit  numeric,
  exit_price   numeric,
  risk_amount  numeric,                                                 -- paper $ risked
  r_multiple   numeric,
  status       text        not null default 'open' check (status in ('open', 'closed')),
  opened_at    timestamptz not null default now(),
  closed_at    timestamptz,
  notes        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists trades_opened_idx on public.trades (opened_at desc);
create index if not exists trades_signal_idx on public.trades (signal_id);
create index if not exists trades_status_idx on public.trades (status);

-- ---------------------------------------------------------------- app_state
create table if not exists public.app_state (
  key         text primary key,
  value       jsonb       not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);
insert into public.app_state (key, value) values
  ('scan_lock',   '{"locked_until": null, "locked_by": null}'),
  ('scan_health', '{"last_scan_at": null, "last_ok_at": null, "last_error": null, "symbols_scanned": 0}')
on conflict (key) do nothing;

-- ---------------------------------------------------------------- helpers
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists signals_touch on public.signals;
create trigger signals_touch before update on public.signals
  for each row execute function public.touch_updated_at();
drop trigger if exists trades_touch on public.trades;
create trigger trades_touch before update on public.trades
  for each row execute function public.touch_updated_at();
drop trigger if exists app_state_touch on public.app_state;
create trigger app_state_touch before update on public.app_state
  for each row execute function public.touch_updated_at();

-- Scan lock: returns true if the caller got the lock. Expires automatically.
create or replace function public.acquire_scan_lock(p_owner text, p_ttl_seconds integer default 240)
returns boolean language plpgsql as $$
declare got integer;
begin
  update public.app_state
     set value = jsonb_build_object('locked_until', now() + make_interval(secs => p_ttl_seconds), 'locked_by', p_owner)
   where key = 'scan_lock'
     and (value->>'locked_until' is null or (value->>'locked_until')::timestamptz < now());
  get diagnostics got = row_count;
  return got = 1;
end $$;

create or replace function public.release_scan_lock(p_owner text)
returns void language sql as $$
  update public.app_state
     set value = '{"locked_until": null, "locked_by": null}'
   where key = 'scan_lock' and value->>'locked_by' = p_owner;
$$;

-- ---------------------------------------------------------------- RLS
-- Writes happen only from server routes using the service-role key (bypasses RLS).
-- Anon/authenticated clients get read-only access, plus marking alerts as read via RPC.
alter table public.signals   enable row level security;
alter table public.trades    enable row level security;
alter table public.app_state enable row level security;

drop policy if exists signals_read on public.signals;
create policy signals_read on public.signals for select to anon, authenticated using (true);
drop policy if exists trades_read on public.trades;
create policy trades_read on public.trades for select to anon, authenticated using (true);
drop policy if exists app_state_read_health on public.app_state;
create policy app_state_read_health on public.app_state for select to anon, authenticated using (key = 'scan_health');

create or replace function public.mark_alerts_read(p_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.signals set alert_read_at = now()
   where alert_read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.acquire_scan_lock(text, integer) from public, anon, authenticated;
revoke all on function public.release_scan_lock(text) from public, anon, authenticated;
grant execute on function public.mark_alerts_read(uuid[]) to anon, authenticated;
