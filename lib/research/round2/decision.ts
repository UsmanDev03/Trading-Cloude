import type { ConfigResult } from "../evaluate";
import type { NullSummary } from "./nulltest";

export type Informative = "yes" | "partial" | "no";
export type Verdict = "ABANDON_SMC_15M" | "SMC_VARIANT_PASSES" | "INCONCLUSIVE";

export interface Decision {
  informative: Informative; smcPass: string[]; smcCandidates: string[]; trendPass: string[]; trendCandidates: string[];
  verdict: Verdict; pivotToTrend: boolean; lines: string[];
}

/** The rule agreed before the run: abandon SMC on 15m if the random-entry test is not significant AND no exit or
    higher-timeframe variant passes the same acceptance gates. A trend benchmark that passes is where to go next. */
export function decide(nullRes: NullSummary, exits: ConfigResult[], htf: ConfigResult[], trend: ConfigResult[], alpha = 0.05): Decision {
  const t = nullRes.modes.time.pGross < alpha, d = nullRes.modes.timeDir.pGross < alpha;
  const informative: Informative = t && d ? "yes" : t || d ? "partial" : "no";
  const smc = exits.concat(htf);
  const smcPass = smc.filter((c) => c.verdict === "PASS").map((c) => c.id);
  const smcCandidates = smc.filter((c) => c.verdict === "CANDIDATE").map((c) => c.id);
  const trendPass = trend.filter((c) => c.verdict === "PASS").map((c) => c.id);
  const trendCandidates = trend.filter((c) => c.verdict === "CANDIDATE").map((c) => c.id);
  const verdict: Verdict = smcPass.length ? "SMC_VARIANT_PASSES" : informative === "no" ? "ABANDON_SMC_15M" : "INCONCLUSIVE";
  const lines: string[] = [];
  lines.push(`Random-entry test (gross R, before fees): p = ${nullRes.modes.time.pGross.toFixed(3)} against random timing, p = ${nullRes.modes.timeDir.pGross.toFixed(3)} against random timing and direction. SMC timing is ${informative === "yes" ? "informative" : informative === "partial" ? "informative in one of the two tests" : "NOT distinguishable from random"}.`);
  lines.push(smcPass.length ? `Passed every gate: ${smcPass.join(", ")}. This still has to survive the sealed hold-out before anything is deployed.` : `No exit-study or higher-timeframe variant passed every gate${smcCandidates.length ? ` (leads that only pass the unadjusted bound: ${smcCandidates.join(", ")})` : ""}.`);
  lines.push(trendPass.length ? `Trend benchmark passed every gate: ${trendPass.join(", ")}.` : `No trend benchmark passed every gate${trendCandidates.length ? ` (leads: ${trendCandidates.join(", ")})` : ""}.`);
  lines.push(verdict === "ABANDON_SMC_15M" ? "Verdict: abandon the SMC 15m approach as an edge. Keep the infrastructure." : verdict === "SMC_VARIANT_PASSES" ? "Verdict: an SMC variant passed on development data. Next step is the one-time hold-out check, not deployment." : "Verdict: inconclusive. There is some timing information, but nothing clears the gates after costs.");
  if (trendPass.length) lines.push("Next step: design the trend-following approach properly (position sizing, portfolio rules) and confirm it on the sealed hold-out.");
  return { informative, smcPass, smcCandidates, trendPass, trendCandidates, verdict, pivotToTrend: trendPass.length > 0, lines };
}
