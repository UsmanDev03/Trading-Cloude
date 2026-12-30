-- Versioned scanner configuration (allowlist / blacklist from the research run).
-- Exactly one row is active. The live scanner reads the active row; only the service role can change it.
create table if not exists public.scanner_config (
  id          uuid primary key default gen_random_uuid(),
  version     text        not null unique,
  config      jsonb       not null,
  is_active   boolean     not null default false,
  created_at  timestamptz not null default now(),
  activated_at timestamptz
);
create unique index if not exists scanner_config_one_active on public.scanner_config (is_active) where is_active;

alter table public.scanner_config enable row level security;
drop policy if exists scanner_config_read on public.scanner_config;
create policy scanner_config_read on public.scanner_config for select to anon, authenticated using (true);

-- atomic switch: deactivate the old row and activate the new one in one statement
create or replace function public.activate_scanner_config(p_version text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.scanner_config where version = p_version) then
    raise exception 'unknown scanner_config version %', p_version;
  end if;
  update public.scanner_config
     set is_active = (version = p_version),
         activated_at = case when version = p_version then now() else activated_at end
   where is_active or version = p_version;
end $$;
revoke all on function public.activate_scanner_config(text) from public, anon, authenticated;
grant execute on function public.activate_scanner_config(text) to service_role;
