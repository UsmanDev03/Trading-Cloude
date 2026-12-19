import type { ScanHealth } from "@/lib/scanner/types";

export type SignalStatus = "pending" | "open" | "win" | "loss" | "timeout" | "cancel";

export interface DashSignal {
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
  level_name: string;
  target_name: string;
  killzone: string;
  status: SignalStatus;
  filled_at: string | null;
  exit_time: string | null;
  r_multiple: number | null;
  fee_r: number | null;
}

export interface ManualTrade {
  id: string;
  signal_id: string | null;
  symbol: string;
  dir: number;
  entry: number;
  stop_loss: number;
  take_profit: number | null;
  exit_price: number | null;
  risk_amount: number | null;
  r_multiple: number | null;
  status: "open" | "closed";
  opened_at: string;
  closed_at: string | null;
  notes: string | null;
}

export interface DashboardData {
  signals: DashSignal[];
  trades: ManualTrade[];
  health: ScanHealth | null;
}
