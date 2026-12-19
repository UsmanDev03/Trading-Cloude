// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { AlertBellView, type AlertBellViewProps } from "@/components/alerts/alert-bell";
import { ALERT_WARNING } from "@/lib/alerts/format";
import type { AlertSignal } from "@/lib/alerts/types";

beforeAll(() => {
  // Radix popover needs these in jsdom
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
afterEach(cleanup);

const mk = (id: string, over: Partial<AlertSignal> = {}): AlertSignal => ({
  id, symbol: "BTCUSDT", dir: 1, signal_time: "2026-12-19T10:00:00Z", created_at: "2026-12-19T10:05:00Z",
  entry: 64000, stop_loss: 63500, take_profit: 65500, rr: 3, setup_type: "FVG", grade: "A+", score: 8,
  status: "pending", r_multiple: null, alert_read_at: null, ...over,
});

function props(over: Partial<AlertBellViewProps> = {}): AlertBellViewProps {
  const items = [mk("a"), mk("b", { symbol: "ETHUSDT", dir: -1, status: "win", r_multiple: 2.4 }), mk("c", { alert_read_at: "2026-12-19T10:30:00Z" })];
  return {
    state: { items, unreadCount: 2, loading: false, error: null, lastUpdated: 1 },
    prefs: { sound: true, browser: true }, permission: "granted", soundReady: true,
    defaultOpen: true, now: Date.parse("2026-12-19T10:20:00Z"),
    onMarkRead: vi.fn(), onMarkAllRead: vi.fn(), onPrefs: vi.fn(), onTestSound: vi.fn(), onEnableBrowser: vi.fn(),
    ...over,
  };
}

describe("AlertBellView", () => {
  it("shows the unread badge and an accessible label", () => {
    render(<AlertBellView {...props({ defaultOpen: false })} />);
    expect(screen.getByTestId("alert-badge").textContent).toBe("2");
    expect(screen.getByLabelText("Signal alerts, 2 unread")).toBeTruthy();
  });
  it("hides the badge when nothing is unread and caps big counts at 99+", () => {
    const p = props({ defaultOpen: false });
    const { rerender } = render(<AlertBellView {...p} state={{ ...p.state, unreadCount: 0 }} />);
    expect(screen.queryByTestId("alert-badge")).toBeNull();
    rerender(<AlertBellView {...p} state={{ ...p.state, unreadCount: 250 }} />);
    expect(screen.getByTestId("alert-badge").textContent).toBe("99+");
  });
  it("lists alerts with side, levels and outcome; clicking an unread one marks it read", () => {
    const p = props();
    render(<AlertBellView {...p} />);
    expect(screen.getAllByText("▲ LONG BTCUSDT · A+ FVG").length).toBe(2);
    expect(screen.getByText(/Target hit \+2\.4R/)).toBeTruthy();
    expect(screen.getAllByText(/Entry 64000\.00 · SL 63500\.00 · TP 65500\.00/).length).toBe(3);
    fireEvent.click(screen.getAllByText("▲ LONG BTCUSDT · A+ FVG")[0].closest("button")!);
    expect(p.onMarkRead).toHaveBeenCalledWith(["a"]);
  });
  it("clicking an already-read alert does not call mark-read", () => {
    const p = props();
    render(<AlertBellView {...p} state={{ ...p.state, items: [mk("c", { alert_read_at: "x" })], unreadCount: 0 }} />);
    fireEvent.click(screen.getByText("▲ LONG BTCUSDT · A+ FVG").closest("button")!);
    expect(p.onMarkRead).not.toHaveBeenCalled();
  });
  it("Mark all read works and is disabled with no unread", () => {
    const p = props();
    const { rerender } = render(<AlertBellView {...p} />);
    fireEvent.click(screen.getByText("Mark all read"));
    expect(p.onMarkAllRead).toHaveBeenCalledTimes(1);
    rerender(<AlertBellView {...p} state={{ ...p.state, unreadCount: 0 }} />);
    expect((screen.getByText("Mark all read") as HTMLButtonElement).disabled).toBe(true);
  });
  it("shows the warning text, empty state and polling error", () => {
    const p = props();
    const { rerender } = render(<AlertBellView {...p} state={{ ...p.state, items: [], unreadCount: 0, error: "network down" }} />);
    expect(screen.getByText(ALERT_WARNING)).toBeTruthy();
    expect(screen.getByText(/No signals yet/)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("network down");
    rerender(<AlertBellView {...p} state={{ ...p.state, items: [], unreadCount: 0, loading: true }} />);
    expect(screen.getByText("Loading…")).toBeTruthy();
  });
  it("sound: test button, toggle, and the one-click hint until audio is unlocked", () => {
    const p = props({ soundReady: false });
    render(<AlertBellView {...p} />);
    expect(screen.getByText(/so the browser allows sound/)).toBeTruthy();
    fireEvent.click(screen.getByText("Test"));
    expect(p.onTestSound).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("switch", { name: /sound/i }));
    expect(p.onPrefs).toHaveBeenCalledWith({ sound: false, browser: true });
  });
  it("browser notifications: enable button when undecided, switch when granted, hint when blocked", () => {
    const p = props({ permission: "default" });
    const { rerender } = render(<AlertBellView {...p} />);
    fireEvent.click(screen.getByText("Enable"));
    expect(p.onEnableBrowser).toHaveBeenCalled();
    rerender(<AlertBellView {...p} permission="granted" />);
    fireEvent.click(screen.getByRole("switch", { name: /browser notifications/i }));
    expect(p.onPrefs).toHaveBeenCalledWith({ sound: true, browser: false });
    rerender(<AlertBellView {...p} permission="denied" />);
    expect(screen.getByText("Blocked in browser settings")).toBeTruthy();
    rerender(<AlertBellView {...p} permission="unsupported" />);
    expect(screen.getByText("Not supported here")).toBeTruthy();
  });
});
