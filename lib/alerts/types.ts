export interface AlertSignal {
  id: string;
  symbol: string;
  dir: number;
  signal_time: string;
  created_at: string;
  entry: number;
  stop_loss: number;
  take_profit: number;
  rr: number;
  setup_type: string;
  grade: string;
  score: number;
  status: "pending" | "open" | "win" | "loss" | "timeout" | "cancel";
  r_multiple: number | null;
  alert_read_at: string | null;
}

export interface AlertSnapshot {
  items: AlertSignal[];
  unreadCount: number;
}

export interface AlertPrefs {
  sound: boolean;
  browser: boolean;
}

export interface KeyValueStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}
