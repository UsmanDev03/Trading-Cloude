import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { GET, POST } from "@/app/api/scan/route";

const req = (headers: Record<string, string> = {}, qs = "") =>
  new Request("http://localhost/api/scan" + qs, { headers });

describe("/api/scan auth & config", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    delete process.env.SCAN_SECRET;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it("503 when SCAN_SECRET is not configured", async () => {
    expect((await GET(req())).status).toBe(503);
  });
  it("401 without / with a wrong secret", async () => {
    process.env.SCAN_SECRET = "s3cret";
    expect((await GET(req())).status).toBe(401);
    expect((await POST(req({ "x-scan-secret": "nope" }))).status).toBe(401);
    expect((await GET(req({ authorization: "Bearer wrong!" }))).status).toBe(401);
  });
  it("500 when Supabase env is missing (valid secret, header or bearer)", async () => {
    process.env.SCAN_SECRET = "s3cret";
    expect((await GET(req({ "x-scan-secret": "s3cret" }))).status).toBe(500);
    expect((await GET(req({ authorization: "Bearer s3cret" }))).status).toBe(500);
  });
  it("400 when ?symbols has no known symbol", async () => {
    process.env.SCAN_SECRET = "s3cret";
    process.env.SUPABASE_URL = "http://localhost:1";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "x";
    expect((await GET(req({ "x-scan-secret": "s3cret" }, "?symbols=FOOUSDT"))).status).toBe(400);
  });
});
