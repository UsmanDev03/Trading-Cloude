#!/usr/bin/env node
/* Calls POST /api/scan (used by the GitHub Actions cron; also runnable by hand: `npm run scan`).
   Env: APP_URL, SCAN_SECRET            required
        SCAN_BATCHES (default 1)        split the 20 coins into N sequential calls (use 4 on Netlify free: 10 s limit)
        SCAN_RETRIES (default 2)        retries per call on network errors, 429, 5xx, or "scan already running"
        SCAN_TIMEOUT_MS (default 60000) per-call timeout
   Exit code 1 = the scan did not run (GitHub then marks the workflow failed and can email you). */
import { pathToFileURL } from "node:url";

const int = (v, d) => (v === undefined || v === "" || !Number.isFinite(Number(v)) ? d : Math.trunc(Number(v)));
const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runTrigger({ env, fetchFn = fetch, sleep = sleepReal, log = console }) {
  const secret = env.SCAN_SECRET;
  let base = (env.APP_URL ?? "").trim().replace(/\/+$/, "");
  if (!base || !secret) return fail(log, "APP_URL and SCAN_SECRET must both be set");
  if (!/^https:\/\//i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)) {
    return fail(log, "APP_URL must start with https:// (http:// is only allowed for localhost)");
  }
  const batches = Math.min(20, Math.max(1, int(env.SCAN_BATCHES, 1)));
  const retries = Math.max(0, int(env.SCAN_RETRIES, 2));
  const timeoutMs = Math.max(1000, int(env.SCAN_TIMEOUT_MS, 60000));
  const lockedWaitMs = int(env.SCAN_LOCKED_WAIT_MS, 8000);

  const results = [];
  let failed = 0;
  for (let i = 1; i <= batches; i++) {
    const url = `${base}/api/scan${batches > 1 ? `?batch=${i}&of=${batches}` : ""}`;
    const tag = batches > 1 ? `batch ${i}/${batches}` : "scan";
    let outcome = null;
    for (let attempt = 0; attempt <= retries && !outcome; attempt++) {
      const last = attempt === retries;
      let res;
      try {
        res = await fetchFn(url, { method: "POST", headers: { "x-scan-secret": secret }, signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        if (last) outcome = { kind: "fail", msg: `${tag}: network error: ${e?.name === "TimeoutError" || e?.name === "AbortError" ? "timed out" : e?.message ?? e}` };
        else await sleep(5000 * (attempt + 1));
        continue;
      }
      const body = await res.json().catch(() => ({}));
      if (res.status === 200) {
        outcome = body.scanned === 0 && body.total > 0
          ? { kind: "fail", msg: `${tag}: every coin failed: ${JSON.stringify(body.errors ?? {}).slice(0, 300)}` }
          : { kind: "ok", body };
      } else if (res.status === 202) {
        if (last) outcome = { kind: "skipped", msg: `${tag}: another scan was still running` };
        else await sleep(lockedWaitMs);
      } else if (res.status === 429 || res.status >= 500) {
        if (last) outcome = { kind: "fail", msg: `${tag}: HTTP ${res.status}${body.error ? `: ${body.error}` : ""}` };
        else await sleep(5000 * (attempt + 1));
      } else {
        outcome = { kind: "fail", msg: `${tag}: HTTP ${res.status}${body.error ? `: ${body.error}` : ""} (not retried)` };
      }
    }
    results.push(outcome);
    if (outcome.kind === "ok") {
      const b = outcome.body;
      log.log(`${tag}: scanned ${b.scanned}/${b.total} coins, ${b.newSignals} new, ${b.updatedSignals} updated, ${b.durationMs} ms`);
      const bad = Object.keys(b.errors ?? {}).length + (b.notScanned?.length ?? 0);
      if (bad) log.log(`::warning::${tag}: ${bad} coin(s) not scanned: ${JSON.stringify(b.errors ?? {}).slice(0, 300)} ${b.notScanned?.join(",") ?? ""}`);
    } else if (outcome.kind === "skipped") {
      log.log(`::warning::${outcome.msg}`);
    } else {
      failed++;
      log.error(`::error::${outcome.msg}`);
    }
  }
  return { ok: failed === 0, failed, results };
}

function fail(log, msg) {
  log.error(`::error::${msg}`);
  return { ok: false, failed: 1, results: [] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runTrigger({ env: process.env }).then((r) => process.exit(r.ok ? 0 : 1));
}
