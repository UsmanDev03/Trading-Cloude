/* Validates research/out/allowlist.json, copies it to config/allowlist.json (version-controlled) and activates it in Supabase.
   Usage: npm run research:publish [-- --file=research/out/allowlist.json --no-db] */
import { copyFileSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { publishAllowlist, validateAllowlist, type ConfigDb } from "@/lib/research/config";
import { parseArgs, rootPath, str } from "./common";

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const file = rootPath(str(a, "file", "research/out/allowlist.json"));
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const v = validateAllowlist(raw);
  if (!v.ok) throw new Error(`invalid config: ${v.error}`);
  if (v.config.status === "unresearched") throw new Error("refusing to publish the unresearched placeholder");
  if (v.config.status === "passed" && !v.config.holdout) console.warn("WARNING: the hold-out has not been evaluated (run research:run -- --final first).");
  copyFileSync(file, rootPath("config/allowlist.json"));
  console.log(`Wrote config/allowlist.json (${v.config.version}, ${v.config.status}). Commit it.`);
  if (a["no-db"]) return;

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) { console.log("Supabase env not set: skipped the database. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local."); return; }
  const db = createClient(url, key, { auth: { persistSession: false } });
  const adapter: ConfigDb = {
    async insert(row) {
      const { error } = await db.from("scanner_config").insert(row);
      if (!error) return {};
      return error.code === "23505" ? { duplicate: true } : { error: error.message };
    },
    async activate(version) {
      const { error } = await db.rpc("activate_scanner_config", { p_version: version });
      return error ? { error: error.message } : {};
    },
  };
  const r = await publishAllowlist(adapter, raw);
  console.log(r.ok ? `Database: ${r.message}` : `Database FAILED: ${r.message}`);
  if (!r.ok) process.exit(1);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
