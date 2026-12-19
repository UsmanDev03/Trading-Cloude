-- OPTIONAL fallback: let Supabase itself call /api/scan every 5 minutes (pg_cron + pg_net).
-- Use this instead of the GitHub workflow (not in addition to it) if your repo is private
-- or you don't want to depend on GitHub's scheduler. Run it in the Supabase SQL editor.
-- Do NOT put this file in supabase/migrations: it contains your secrets.
--
-- Before running: Dashboard > Database > Extensions > enable "pg_cron" and "pg_net".
-- Then replace the two placeholder values below.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1) Secrets live in Supabase Vault, not in the cron job text
select vault.create_secret('https://YOUR-SITE.netlify.app', 'scan_app_url');
select vault.create_secret('PASTE-THE-SAME-VALUE-AS-SCAN_SECRET', 'scan_secret');
-- (to change one later: select vault.update_secret(id, 'new value') using the id from vault.secrets)

-- 2) Helper that POSTs to the app. p_batch/p_of split the coins (same as ?batch=&of= on the API).
create or replace function public.trigger_scan(p_batch integer default null, p_of integer default null)
returns bigint
language plpgsql
security definer
set search_path = public, vault, net
as $$
declare
  base   text;
  secret text;
  target text;
  req_id bigint;
begin
  select decrypted_secret into base   from vault.decrypted_secrets where name = 'scan_app_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'scan_secret';
  if base is null or secret is null then
    raise exception 'scan_app_url / scan_secret missing in vault';
  end if;
  target := rtrim(base, '/') || '/api/scan'
         || case when p_batch is not null then format('?batch=%s&of=%s', p_batch, p_of) else '' end;
  select net.http_post(
           url := target,
           headers := jsonb_build_object('Content-Type', 'application/json', 'x-scan-secret', secret),
           body := '{}'::jsonb,
           timeout_milliseconds := 55000
         ) into req_id;
  return req_id;
end $$;
revoke all on function public.trigger_scan(integer, integer) from public, anon, authenticated;

-- 3) Schedule. Pick ONE of the two options.

-- Option A: one call for all 20 coins every 5 minutes (host with a >= 30 s function limit)
select cron.schedule('smc-scan', '*/5 * * * *', $$select public.trigger_scan()$$);

-- Option B: 4 batches of 5 coins, one per minute offset (Netlify free: 10 s limit).
-- Offsets matter: batches share one lock, so they must not run in the same minute.
-- select cron.schedule('smc-scan-1', '0-59/5 * * * *', $$select public.trigger_scan(1, 4)$$);
-- select cron.schedule('smc-scan-2', '1-59/5 * * * *', $$select public.trigger_scan(2, 4)$$);
-- select cron.schedule('smc-scan-3', '2-59/5 * * * *', $$select public.trigger_scan(3, 4)$$);
-- select cron.schedule('smc-scan-4', '3-59/5 * * * *', $$select public.trigger_scan(4, 4)$$);

-- Check it works (after ~5 minutes):
--   select jobname, status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;
--   select id, status_code, left(content::text, 200) as body, created from net._http_response order by created desc limit 10;
-- Stop it:
--   select cron.unschedule('smc-scan');   -- or smc-scan-1 ... smc-scan-4
