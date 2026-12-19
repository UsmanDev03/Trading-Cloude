import type { NewSignal, ScanHealth, ScanStore, SignalPatch, SignalRow } from "@/lib/scanner/types";

/** In-memory ScanStore that enforces the same constraints as the SQL schema. */
export class MemoryStore implements ScanStore {
  rows: SignalRow[] = [];
  cursors: Record<string, number> = {};
  health: ScanHealth | null = null;
  lockedBy: string | null = null;
  private seq = 0;

  async acquireLock(owner: string) {
    if (this.lockedBy) return false;
    this.lockedBy = owner;
    return true;
  }
  async releaseLock(owner: string) {
    if (this.lockedBy === owner) this.lockedBy = null;
  }
  async loadActive() {
    return this.rows.filter((r) => r.status === "pending" || r.status === "open").map((r) => ({ ...r }));
  }
  async loadCursors() {
    return { ...this.cursors };
  }
  async saveCursors(c: Record<string, number>) {
    this.cursors = { ...c };
  }
  async insertSignal(s: NewSignal) {
    if (this.rows.some((r) => r.symbol === s.symbol && r.signal_time === s.signal_time && r.dir === s.dir)) return false;
    const live = s.status === "pending" || s.status === "open";
    if (live && this.rows.some((r) => r.symbol === s.symbol && (r.status === "pending" || r.status === "open"))) {
      throw new Error("signals_one_active_per_symbol violated");
    }
    this.rows.push({ ...s, id: `id-${++this.seq}` });
    return true;
  }
  async updateSignal(id: string, patch: SignalPatch) {
    const r = this.rows.find((x) => x.id === id);
    if (!r) throw new Error("no such row");
    Object.assign(r, patch);
  }
  async loadHealth() {
    return this.health;
  }
  async saveHealth(h: ScanHealth) {
    this.health = h;
  }
}
