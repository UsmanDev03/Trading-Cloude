// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const downloadCsv = vi.hoisted(() => vi.fn());
vi.mock("@/lib/dashboard/csv", async (orig) => ({ ...(await orig<typeof import("@/lib/dashboard/csv")>()), downloadCsv }));

import { Dashboard } from "@/components/dashboard/dashboard";
import type { DashboardDeps } from "@/lib/dashboard/api";
import type { DashSignal, DashboardData, ManualTrade } from "@/lib/dashboard/types";
import type { ScanHealth } from "@/lib/scanner/types";

const NOW = Date.parse("2026-12-19T12:00:00Z");
const P_ID = "11111111-1111-4111-8111-111111111111";
const O_ID = "22222222-2222-4222-8222-222222222222";
let seq = 0;
const sig = (o: Partial<DashSignal> = {}): DashSignal => ({
  id: `s${++seq}`, symbol: "BTCUSDT", dir: 1, signal_time: "2026-12-18T08:00:00Z", created_at: "2026-12-18T08:15:00Z",
  entry: 100, stop_loss: 99, take_profit: 103, rr: 3, setup_type: "FVG", grade: "A+", score: 8, level_name: "PDH", target_name: "PWH",
  killzone: "NY", status: "win", filled_at: "2026-12-18T08:30:00Z", exit_time: "2026-12-18T10:00:00Z", r_multiple: 2, fee_r: 0.1, ...o,
});
const health = (o: Partial<ScanHealth> = {}): ScanHealth => ({
  last_scan_at: new Date(NOW - 2 * 60000).toISOString(), last_ok_at: new Date(NOW - 2 * 60000).toISOString(), last_error: null,
  symbols_scanned: 20, symbols_total: 20, duration_ms: 4200, new_signals: 0, updated_signals: 0, errors: {}, ...o,
});
const trade = (o: Partial<ManualTrade> = {}): ManualTrade => ({
  id: "t1", signal_id: null, symbol: "SOLUSDT", dir: 1, entry: 100, stop_loss: 95, take_profit: 110, exit_price: null, risk_amount: null,
  r_multiple: null, status: "open", opened_at: "2026-12-18T12:00:00Z", closed_at: null, notes: null, ...o,
});

function dataset(): DashboardData {
  return {
    signals: [
      sig({ id: "w", status: "win", r_multiple: 2, exit_time: "2026-12-18T10:00:00Z" }),
      sig({ id: "l", symbol: "ETHUSDT", dir: -1, status: "loss", r_multiple: -1.1, exit_time: "2026-12-17T10:00:00Z" }),
      sig({ id: "t", symbol: "SOLUSDT", status: "timeout", r_multiple: 0.5, exit_time: "2026-12-10T10:00:00Z" }),
      sig({ id: "c1", status: "cancel", r_multiple: null, filled_at: null, signal_time: "2026-12-18T09:00:00Z", exit_time: "2026-12-18T10:30:00Z" }),
      sig({ id: "c2", symbol: "ETHUSDT", status: "cancel", r_multiple: null, filled_at: null, signal_time: "2026-12-15T08:00:00Z", exit_time: "2026-12-15T13:00:00Z" }),
      sig({ id: P_ID, status: "pending", r_multiple: null, filled_at: null, exit_time: null, signal_time: "2026-12-19T11:45:00Z" }),
      sig({ id: O_ID, symbol: "ETHUSDT", dir: -1, entry: 3000, stop_loss: 3050, take_profit: 2850, status: "open", r_multiple: null, exit_time: null, signal_time: "2026-12-19T09:00:00Z" }),
    ],
    trades: [trade({ id: "t1", signal_id: P_ID }), trade({ id: "t2", symbol: "XRPUSDT", status: "closed", exit_price: 110, r_multiple: 2, notes: "good" })],
    health: health(),
  };
}

function makeDeps(data: DashboardData = dataset(), o: Partial<DashboardDeps> = {}): DashboardDeps {
  return {
    load: vi.fn(async () => data),
    createTrade: vi.fn(async () => undefined),
    closeTrade: vi.fn(async () => undefined),
    deleteTrade: vi.fn(async () => undefined),
    scanNow: vi.fn(async () => ({ ok: true, scanned: 20, total: 20, newSignals: 1, updatedSignals: 0, notScanned: [], errors: {}, durationMs: 3000 })),
    ...o,
  };
}
const mount = (deps: DashboardDeps) => render(<Dashboard deps={deps} now={() => NOW} />);
const text = (id: string) => screen.getByTestId(id).textContent;
const openTab = (name: RegExp) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("Dashboard", () => {
  it("shows loading, then the stats for the default 30-day range", async () => {
    mount(makeDeps());
    expect(screen.getByText("Loading…")).toBeTruthy();
    await waitFor(() => expect(text("stat-trades")).toBe("3"));
    expect(text("stat-winrate")).toBe("66.7%");
    expect(text("stat-avgr")).toBe("+0.47R");
    expect(text("stat-totalr")).toBe("+1.40R");
    expect(text("stat-maxdd")).toBe("1.10R");
    expect(text("stat-missed")).toBe("2");
    expect(screen.getByTestId("equity-chart")).toBeTruthy();
  });

  it("range buttons recompute everything (7 days drops the 9-day-old trade)", async () => {
    mount(makeDeps());
    await waitFor(() => expect(text("stat-trades")).toBe("3"));
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    expect(text("stat-trades")).toBe("2");
    expect(text("stat-winrate")).toBe("50.0%");
    expect(text("stat-totalr")).toBe("+0.90R");
    fireEvent.click(screen.getByRole("button", { name: "All time" }));
    expect(text("stat-trades")).toBe("3");
  });

  it("coin filter limits stats, live signals and history", async () => {
    mount(makeDeps());
    await waitFor(() => expect(text("stat-trades")).toBe("3"));
    fireEvent.change(screen.getByLabelText("Coin filter"), { target: { value: "ETHUSDT" } });
    expect(text("stat-trades")).toBe("1");
    expect(text("stat-winrate")).toBe("0.0%");
    expect(screen.getAllByTestId("live-row").length).toBe(1);
    expect(screen.getAllByTestId("history-row").length).toBe(1);
  });

  it("current signals: live rows, 'Logged' badge for signals already logged, button for the others", async () => {
    mount(makeDeps());
    await waitFor(() => expect(screen.getAllByTestId("live-row").length).toBe(2));
    const rows = screen.getAllByTestId("live-row");
    expect(within(rows[0]).getByText("Logged")).toBeTruthy(); // p (newest) is already logged via t1
    expect(within(rows[1]).getByText("I took this trade")).toBeTruthy();
    expect(within(rows[1]).getByText("Open: entry filled")).toBeTruthy();
  });

  it("'I took this trade' opens a pre-filled form and saves the payload", async () => {
    const deps = makeDeps();
    mount(deps);
    await waitFor(() => expect(screen.getAllByTestId("live-row").length).toBe(2));
    fireEvent.click(screen.getByText("I took this trade"));
    expect((screen.getByLabelText("Entry price") as HTMLInputElement).value).toBe("3000");
    expect((screen.getByLabelText("Stop loss") as HTMLInputElement).value).toBe("3050");
    expect((screen.getByLabelText("Target (optional)") as HTMLInputElement).value).toBe("2850");
    expect((screen.getByLabelText("Side") as HTMLSelectElement).value).toBe("-1");
    fireEvent.change(screen.getByLabelText("Entry price"), { target: { value: "3005.5" } });
    fireEvent.change(screen.getByLabelText("Amount risked (optional)"), { target: { value: "25" } });
    fireEvent.click(screen.getByText("Save trade"));
    await waitFor(() => expect(deps.createTrade).toHaveBeenCalledTimes(1));
    expect(deps.createTrade).toHaveBeenCalledWith({
      signal_id: O_ID, symbol: "ETHUSDT", dir: -1, entry: 3005.5, stop_loss: 3050, take_profit: 2850, risk_amount: 25, notes: null,
    });
    expect(toast.success).toHaveBeenCalledWith("Trade logged");
    await waitFor(() => expect(screen.queryByText("Save trade")).toBeNull()); // dialog closed
    expect(deps.load).toHaveBeenCalledTimes(2); // refreshed
  });

  it("form validation: blank price and wrong-side stop show errors and nothing is sent", async () => {
    const deps = makeDeps();
    mount(deps);
    await waitFor(() => expect(screen.getAllByTestId("live-row").length).toBe(2));
    fireEvent.click(screen.getByText("I took this trade"));
    fireEvent.change(screen.getByLabelText("Entry price"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Stop loss"), { target: { value: "2900" } }); // short: stop must be above entry
    fireEvent.click(screen.getByText("Save trade"));
    expect(await screen.findByText("Required")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Entry price"), { target: { value: "3000" } });
    fireEvent.click(screen.getByText("Save trade"));
    expect(await screen.findByText("Stop must be above entry for a short")).toBeTruthy();
    expect(deps.createTrade).not.toHaveBeenCalled();
  });

  it("server errors stay in the dialog", async () => {
    const deps = makeDeps(dataset(), { createTrade: vi.fn(async () => { throw new Error("This signal already has an open logged trade"); }) });
    mount(deps);
    await waitFor(() => expect(screen.getAllByTestId("live-row").length).toBe(2));
    fireEvent.click(screen.getByText("I took this trade"));
    fireEvent.click(screen.getByText("Save trade"));
    expect((await screen.findByRole("alert")).textContent).toContain("already has an open logged trade");
    expect(screen.getByText("Save trade")).toBeTruthy();
  });

  it("scanner health: status text, errors and the Scan now button", async () => {
    const data = dataset();
    data.health = health({ symbols_scanned: 18, errors: { ETHUSDT: "HTTP 451", SOLUSDT: "stale data" } });
    mount(makeDeps(data));
    await waitFor(() => expect(screen.getByTestId("health-text").getAttribute("data-level")).toBe("warn"));
    expect(text("health-text")).toContain("18/20 coins OK, 2 failed");
    expect(text("health-errors")).toContain("ETHUSDT: HTTP 451");
  });

  it("Scan now: disabled while running, toasts the result, then reloads", async () => {
    let finish: () => void = () => undefined;
    const deps = makeDeps(dataset(), {
      scanNow: vi.fn(() => new Promise((r) => { finish = () => r({ ok: true, scanned: 20, total: 20, newSignals: 2, updatedSignals: 0, notScanned: [], errors: {}, durationMs: 1 }); })),
    });
    mount(deps);
    await waitFor(() => expect(text("stat-trades")).toBe("3"));
    fireEvent.click(screen.getByTestId("scan-now"));
    await waitFor(() => expect((screen.getByTestId("scan-now") as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByText("Scanning…")).toBeTruthy();
    finish();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Scanned 20/20 coins · 2 new signals"));
    await waitFor(() => expect((screen.getByTestId("scan-now") as HTMLButtonElement).disabled).toBe(false));
    expect(deps.load).toHaveBeenCalledTimes(2);
  });

  it("Scan now: rate-limit / failure messages and the already-running case", async () => {
    const deps = makeDeps(dataset(), { scanNow: vi.fn(async () => { throw new Error("A scan just ran. Try again in 20 s."); }) });
    const { unmount } = mount(deps);
    await waitFor(() => expect(text("stat-trades")).toBe("3"));
    fireEvent.click(screen.getByTestId("scan-now"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("A scan just ran. Try again in 20 s."));
    unmount();
    const locked = makeDeps(dataset(), { scanNow: vi.fn(async () => ({ ok: true, skipped: "locked" as const, scanned: 0, total: 20, newSignals: 0, updatedSignals: 0, notScanned: [], errors: {}, durationMs: 1 })) });
    mount(locked);
    await waitFor(() => expect(text("stat-trades")).toBe("3"));
    fireEvent.click(screen.getByTestId("scan-now"));
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
  });

  it("shows a load error banner and keeps the page usable", async () => {
    mount(makeDeps(dataset(), { load: vi.fn(async () => { throw new Error("network down"); }) }));
    expect((await screen.findByTestId("load-error")).textContent).toContain("network down");
    expect(screen.getByTestId("scan-now")).toBeTruthy();
  });

  it("empty database: zeros, empty states, no crash", async () => {
    mount(makeDeps({ signals: [], trades: [], health: null }));
    await waitFor(() => expect(text("stat-trades")).toBe("0"));
    expect(text("stat-winrate")).toBe("–");
    expect(screen.getByTestId("no-live")).toBeTruthy();
    expect(screen.getByTestId("no-history")).toBeTruthy();
    expect(screen.getByTestId("equity-empty")).toBeTruthy();
    expect(text("health-text")).toContain("No scan has run yet");
    expect((screen.getByText("Export signals CSV").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("history: result filter and pagination", async () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      sig({ id: `h${i}`, status: i % 2 ? "loss" : "win", r_multiple: i % 2 ? -1 : 2, exit_time: `2026-12-1${i % 9}T10:00:00Z` }),
    );
    mount(makeDeps({ signals: many, trades: [], health: health() }));
    await waitFor(() => expect(screen.getAllByTestId("history-row").length).toBe(15));
    expect(text("page-info")).toBe("Page 1 / 2");
    fireEvent.click(screen.getByText("Next"));
    expect(screen.getAllByTestId("history-row").length).toBe(5);
    expect(text("page-info")).toBe("Page 2 / 2");
    fireEvent.change(screen.getByLabelText("Result"), { target: { value: "loss" } });
    expect(text("page-info")).toBe("Page 1 / 1"); // filter resets the page
    expect(screen.getAllByTestId("history-row").length).toBe(10);
  });

  it("missed tab lists not-filled signals with the reason", async () => {
    mount(makeDeps());
    await waitFor(() => expect(text("stat-trades")).toBe("3"));
    openTab(/Missed/);
    const rows = await screen.findAllByTestId("missed-row");
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain("Price moved away before entry");
    expect(rows[1].textContent).toContain("Entry never reached (window expired)");
  });

  it("my trades: summary, close with R preview, two-step delete, CSV export", async () => {
    const deps = makeDeps();
    mount(deps);
    await waitFor(() => expect(text("stat-trades")).toBe("3"));
    openTab(/My trades/);
    expect((await screen.findAllByTestId("mine-row")).length).toBe(2);
    expect(text("mine-summary")).toContain("1 closed · 1 open");
    // close the open long (entry 100, stop 95) at 110 -> +2R
    fireEvent.click(screen.getByText("Close"));
    fireEvent.change(screen.getByLabelText("Exit price"), { target: { value: "110" } });
    expect(text("r-preview")).toContain("+2.00R");
    fireEvent.click(screen.getByText("Close trade"));
    await waitFor(() => expect(deps.closeTrade).toHaveBeenCalledWith("t1", 110));
    // delete needs a second click
    fireEvent.click(screen.getAllByText("Delete")[0]);
    expect(deps.deleteTrade).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Confirm delete"));
    await waitFor(() => expect(deps.deleteTrade).toHaveBeenCalledTimes(1));
    // exports
    fireEvent.click(screen.getByText("Export CSV"));
    expect(downloadCsv).toHaveBeenCalledTimes(1);
    expect(downloadCsv.mock.calls[0][0]).toMatch(/^my-trades-2026-12-19\.csv$/);
    expect(downloadCsv.mock.calls[0][1]).toContain("opened_at_utc,symbol,side");
  });

  it("log a trade by hand and export the filtered signals", async () => {
    const deps = makeDeps();
    mount(deps);
    await waitFor(() => expect(text("stat-trades")).toBe("3"));
    openTab(/My trades/);
    fireEvent.click(await screen.findByText("Log a trade"));
    fireEvent.change(screen.getByLabelText("Entry price"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("Stop loss"), { target: { value: "48" } });
    fireEvent.click(screen.getByText("Save trade"));
    await waitFor(() => expect(deps.createTrade).toHaveBeenCalledWith(expect.objectContaining({ symbol: "BTCUSDT", dir: 1, entry: 50, stop_loss: 48, signal_id: null })));
    fireEvent.click(screen.getByText("Export signals CSV"));
    expect(downloadCsv.mock.calls[0][0]).toBe("signals-30d-2026-12-19.csv");
    expect(downloadCsv.mock.calls[0][1].split("\r\n").length).toBe(1 + 7 + 1); // header + 7 signals + trailing newline
  });

  it("shows the paper-trading disclaimer", async () => {
    mount(makeDeps());
    await waitFor(() => expect(text("stat-trades")).toBe("3"));
    expect(screen.getByText(/not financial advice/i)).toBeTruthy();
  });
});
