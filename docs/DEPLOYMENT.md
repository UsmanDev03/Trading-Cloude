# Setup and deployment

Order: Supabase, local `.env.local`, deploy, start the cron. About 20 minutes.

## 1. Supabase

1. Create a project at supabase.com (free tier is fine).
2. SQL editor: paste and run `supabase/migrations/20261219000000_init_schema.sql`.
3. Project Settings > API: copy the **Project URL**, the **anon** key and the **service_role** key.
   The service_role key is a secret: it only goes in server environment variables.

## 2. Local run (`.env.local`)

```bash
cp .env.example .env.local        # then fill it in
openssl rand -hex 32              # paste the output as SCAN_SECRET
npm install
npm run dev                       # http://localhost:3000
```

`.env.local` needs `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SCAN_SECRET`.
Trigger one scan by hand (second terminal), then reload the page:

```bash
APP_URL=http://localhost:3000 SCAN_SECRET=<your secret> npm run scan
```

Checks: `npm test` (all tests) and `npm run typecheck`.

## 3. Deploy (Netlify)

1. Push the repo to GitHub, then Netlify > Add new site > Import from Git. `netlify.toml` already sets the build.
2. Site configuration > Environment variables: add the four variables above (same names).
   `NEXT_PUBLIC_*` values are baked in at build time, so set them **before** the first build (or redeploy after).
3. Optional: `SCAN_BUDGET_MS=7000`. Netlify's free plan stops synchronous functions at 10 s, so scans are split into batches (below).
4. Open the site. The dashboard should load with "No scan has run yet".

Binance may refuse some data-centre regions (HTTP 451 on `api.binance.com`). The scanner falls back to `data-api.binance.vision`.
If a coin still reports an error in the Scanner status box, that message is the Binance response.

## 4. Automatic scanning: GitHub Actions (default)

1. Repo > Settings > Secrets and variables > Actions > **Secrets**: add `APP_URL` (e.g. `https://your-site.netlify.app`, no trailing slash) and `SCAN_SECRET` (same value as on Netlify).
2. Optional **Variables**: `SCAN_BATCHES` (default `4` = four calls of 5 coins; set `1` on a host without a 10 s limit).
3. Actions tab > "Scan" > **Run workflow** to test. A green run prints `scanned 5/20 ...` per batch.
4. From then on it runs every 5 minutes. Failed runs show a red X, and GitHub emails you about failed scheduled runs.

Limits to know:
- **Private repos**: GitHub's free minutes are limited and a run every 5 minutes (about 8,600 a month, each billed at least a minute) will use them up. Use a public repo, or use option 5.
- **Public repos**: scheduled workflows are disabled after 60 days without repo activity. Any commit, or re-enabling in the Actions tab, restarts it.
- Runs can start a few minutes late. The scanner catches up on up to 6 hours of candles, so a late run does not lose signals.

## 5. Fallback: Supabase pg_cron

Use this instead of the workflow if the repo is private. Disable the workflow first (Actions > Scan > ... > Disable workflow).

1. Supabase > Database > Extensions: enable `pg_cron` and `pg_net`.
2. Open `supabase/optional/pg_cron_scan.sql`, replace the two placeholders, run it in the SQL editor.
3. Choose option A (one call) or B (four batches on offset minutes) in the schedule section.
4. After 5 minutes check the two queries at the bottom of the file.

## 6. Verify it works

- Dashboard > Scanner status shows "All 20/20 coins OK, N min ago".
- `/api/scan` without the secret returns 401. With it: `curl -X POST -H "x-scan-secret: $SCAN_SECRET" https://your-site/api/scan`.
- Leave the dashboard open: new signals ring the bell, toast and beep (click the page once so the browser allows sound).

| Symptom | Cause |
|---|---|
| Workflow: `HTTP 401` | `SCAN_SECRET` differs between GitHub and Netlify |
| Workflow: `HTTP 503 ... SCAN_SECRET is not configured` | variable missing on the host, or not redeployed after adding it |
| Workflow: `HTTP 500 ... Supabase ... not configured` | `SUPABASE_SERVICE_ROLE_KEY` or URL missing on the host |
| `HTTP 502/504` or "timed out" | function time limit: raise `SCAN_BATCHES` (e.g. 5) and set `SCAN_BUDGET_MS=7000` |
| Status "Only 5/20 coins scanned" | a batch is failing or not scheduled; the box lists errors |
| Dashboard says Supabase is not configured | the `NEXT_PUBLIC_*` vars were not set before the build |

These are paper-trading signals, not financial advice.
