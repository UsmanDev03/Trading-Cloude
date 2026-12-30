/* The pre-registered hypotheses. Fixed BEFORE looking at results; adding configs later raises the multiple-testing bar. */
import type { Clause } from "./spec";

export interface FilterConfig { id: string; label: string; spec: Clause[] }

const htf384: Clause = { field: "htf384", op: "eq", value: true };
const h4ema: Clause = { field: "h4ema", op: "eq", value: true };
const h4struct: Clause = { field: "h4struct", op: "eq", value: "agree" };
const session: Clause = { field: "session", op: "in", value: ["London", "New York"] };
const gradeA: Clause = { field: "grade", op: "in", value: ["A+", "A"] };

export const CONFIGS: FilterConfig[] = [
  { id: "C00", label: "Base SMC (control, not a hypothesis)", spec: [] },
  { id: "C01", label: "Trend: price vs EMA-384 (4-day) agrees", spec: [htf384] },
  { id: "C02", label: "Trend: closed 4H bar vs 4H EMA-50 agrees", spec: [h4ema] },
  { id: "C03", label: "Trend: closed 4H swing structure agrees", spec: [h4struct] },
  { id: "C04", label: "15m ADX(14) >= 25 (trending)", spec: [{ field: "adx15", op: "gte", value: 25 }] },
  { id: "C05", label: "15m ADX(14) < 25 (ranging)", spec: [{ field: "adx15", op: "lt", value: 25 }] },
  { id: "C06", label: "4H ADX(14) >= 25 (trending)", spec: [{ field: "adx4h", op: "gte", value: 25 }] },
  { id: "C07", label: "4H ADX(14) < 25 (ranging)", spec: [{ field: "adx4h", op: "lt", value: 25 }] },
  { id: "C08", label: "Session: London 07-11 or New York 12-16 UTC", spec: [session] },
  { id: "C09", label: "Grade A or A+ (score >= 6)", spec: [gradeA] },
  { id: "C10", label: "Grade A+ only (score >= 8)", spec: [{ field: "grade", op: "eq", value: "A+" }] },
  { id: "C11", label: "Fee <= 0.15R (stop not too tight)", spec: [{ field: "feeR", op: "lte", value: 0.15 }] },
  { id: "C12", label: "Session + grade A/A+", spec: [session, gradeA] },
  { id: "C13", label: "EMA-384 trend + grade A/A+", spec: [htf384, gradeA] },
  { id: "C14", label: "4H structure + session", spec: [h4struct, session] },
];
/** number of hypotheses (everything except the control) */
export const HYPOTHESES = CONFIGS.length - 1;
