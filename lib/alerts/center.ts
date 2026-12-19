/* Framework-free alert controller: polls, detects NEW unread signals, marks read.
   The React hook is a thin wrapper, so all of this is testable without a browser. */
import type { AlertSignal, AlertSnapshot, KeyValueStorage } from "./types";

export const POLL_MS = 20000;
export const LAST_SEEN_KEY = "smc.alerts.lastSeen";

export interface CenterState {
  items: AlertSignal[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  lastUpdated: number | null;
}

export interface CenterDeps {
  load(): Promise<AlertSnapshot>;
  markRead(ids: string[] | null): Promise<number>;
  onNew(items: AlertSignal[]): void;
  storage: KeyValueStorage;
  intervalMs?: number;
  now?: () => number;
}

export class AlertCenter {
  state: CenterState = { items: [], unreadCount: 0, loading: true, error: null, lastUpdated: null };
  private listeners = new Set<(s: CenterState) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private inflight = false;
  private marking = 0;

  constructor(private d: CenterDeps) {}

  subscribe(fn: (s: CenterState) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private set(patch: Partial<CenterState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn(this.state));
  }
  private now() {
    return (this.d.now ?? Date.now)();
  }

  start() {
    if (this.timer) return;
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.d.intervalMs ?? POLL_MS);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async refresh(): Promise<void> {
    if (this.inflight || this.marking > 0) return; // never overlap, never overwrite an optimistic update
    this.inflight = true;
    try {
      const snap = await this.d.load();
      this.detectNew(snap.items);
      this.set({ items: snap.items, unreadCount: snap.unreadCount, loading: false, error: null, lastUpdated: this.now() });
    } catch (e) {
      this.set({ loading: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      this.inflight = false;
    }
  }

  /** New = unread and created after the newest signal this browser has already seen. */
  private detectNew(items: AlertSignal[]) {
    const raw = this.d.storage.get(LAST_SEEN_KEY);
    const newest = items.reduce((m, a) => Math.max(m, Date.parse(a.created_at)), 0);
    if (raw === null) {
      // first ever load: existing signals are a baseline, never toasted
      this.d.storage.set(LAST_SEEN_KEY, String(newest));
      return;
    }
    const lastSeen = Number(raw);
    const fresh = items
      .filter((a) => a.alert_read_at === null && Date.parse(a.created_at) > lastSeen)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    if (newest > lastSeen) this.d.storage.set(LAST_SEEN_KEY, String(newest));
    if (fresh.length) this.d.onNew(fresh);
  }

  async markRead(ids: string[]): Promise<void> {
    const before = this.state;
    const set = new Set(ids);
    const stamp = new Date(this.now()).toISOString();
    let changed = 0;
    const items = before.items.map((a) => {
      if (set.has(a.id) && a.alert_read_at === null) {
        changed++;
        return { ...a, alert_read_at: stamp };
      }
      return a;
    });
    if (!changed) return;
    this.set({ items, unreadCount: Math.max(0, before.unreadCount - changed) });
    await this.commit(() => this.d.markRead(ids), before);
  }

  async markAllRead(): Promise<void> {
    const before = this.state;
    if (before.unreadCount === 0) return;
    const stamp = new Date(this.now()).toISOString();
    this.set({ items: before.items.map((a) => (a.alert_read_at === null ? { ...a, alert_read_at: stamp } : a)), unreadCount: 0 });
    await this.commit(() => this.d.markRead(null), before);
  }

  private async commit(write: () => Promise<number>, rollback: CenterState) {
    this.marking++;
    try {
      await write();
    } catch (e) {
      this.set({ items: rollback.items, unreadCount: rollback.unreadCount, error: `Could not mark as read: ${e instanceof Error ? e.message : String(e)}` });
      return;
    } finally {
      this.marking--;
    }
    await this.refresh(); // re-sync with the database
  }
}
