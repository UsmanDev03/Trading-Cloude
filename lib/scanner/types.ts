export type SignalStatus = "pending" | "open" | "win" | "loss" | "timeout" | "cancel";

/** A row of public.signals as the scanner reads it. */
export interface SignalRow {
  id: string;
  symbol: string;
  timeframe: string;
  dir: number;
  signal_time: string; // ISO, open time of the signal candle
  candle_index: number | null;
  entry: number;
  stop_loss: number;
  take_profit: number;
  stop_dist: number;
  rr: number;
  setup_type: string;
  grade: string;
  score: number;
  level_name: string;
  level_price: number;
  target_name: string;
  killzone: string;
  why: string[];
  status: SignalStatus;
  filled_at: string | null;
  exit_time: string | null;
  r_multiple: number | null;
  fee_r: number | null;
  fee_pct: number;
  max_fee_r: number;
  alert_read_at: string | null;
}

export type NewSignal = Omit<SignalRow, "id">;

export interface SignalPatch {
  status: SignalStatus;
  filled_at: string | null;
  exit_time: string | null;
  r_multiple: number | null;
  fee_r: number | null;
}

export interface SymbolState {
  active: SignalRow | null;
  /** open time of the last candle already examined for detection */
  cursorT: number | null;
}

export interface SymbolResult {
  symbol: string;
  update: { id: string; patch: SignalPatch } | null;
  inserts: NewSignal[];
  cursorT: number | null;
}

export interface ScanHealth {
  last_scan_at: string;
  last_ok_at: string | null;
  last_error: string | null;
  symbols_scanned: number;
  symbols_total: number;
  duration_ms: number;
  new_signals: number;
  updated_signals: number;
  errors: Record<string, string>;
  /** last successful scan / current error per coin (lets batched scans report one combined health) */
  per_symbol?: Record<string, { ok_at: string | null; error: string | null }>;
}

export interface ScanStore {
  acquireLock(owner: string, ttlSeconds: number): Promise<boolean>;
  releaseLock(owner: string): Promise<void>;
  loadActive(): Promise<SignalRow[]>;
  loadCursors(): Promise<Record<string, number>>;
  saveCursors(cursors: Record<string, number>): Promise<void>;
  /** Returns false if the signal already existed (duplicate), throws on other errors. */
  insertSignal(s: NewSignal): Promise<boolean>;
  updateSignal(id: string, patch: SignalPatch): Promise<void>;
  loadHealth(): Promise<ScanHealth | null>;
  saveHealth(h: ScanHealth): Promise<void>;
}
