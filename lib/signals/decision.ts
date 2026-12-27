import type { Candle } from "@/lib/market/provider";
import type { BuyRecommendation } from "./scan-symbol";
import { priceToTicks, ticksToPrice } from "./ticks";
import { causalSavitzkyGolay } from "./sequential-evidence";
import { latestKnownSwingHigh } from "./prediction-observation";
import policy from "./execution-policy.json";

export function nearestLowerPeriod(rows: Candle[], end: number, tick: number) {
  const low = priceToTicks(rows[end].low, tick);
  for (let i = end - 1; i >= 0; i--) {
    if (priceToTicks(rows[i].low, tick) < low) return end - i;
  }
  return null;
}

export function assessSetup(r: BuyRecommendation, rows: Candle[], atr: number) {
  const i = rows.length - 1;
  const c = rows[i];
  const range = c.high - c.low;
  const prior = rows.slice(i - 20, i);
  const volumes = prior.map(x => x.volume).sort((a,b) => a-b);
  const median = volumes.length === 20 ? (volumes[9]+volumes[10])/2 : 0;
  const location = range > 0 ? (c.close-c.low)/range : 0;
  const demand = median > 0 && range > 0 ? (2*location-1)*Math.log1p(c.volume/median) : null;
  const acceleration = atr > 0 ? (causalSavitzkyGolay(rows,i).slope -
    causalSavitzkyGolay(rows,i-1).slope)*c.close/atr : null;
  const support = Math.min(...prior.slice(-5).map(x=>x.low));
  const ticks = (p:number) => priceToTicks(p,r.tickSize);
  const reclaim = ticks(c.low)<ticks(support) && ticks(c.close)>ticks(support);
  const rejection = location >= 0.65 && atr > 0 && c.close-c.low >= 0.5*atr;
  const developing = rejection && (acceleration ?? 0)>0 && ((demand ?? 0)>0 || reclaim);
  const conflicts: string[] = [];
  const severe: string[] = [];
  if (location < 0.35) severe.push("Close near the low");
  if ((r.sequentialEvidence?.sgSlope ?? 0)<0 && (acceleration ?? 0)<0) severe.push("Decline accelerating");
  if ((r.confirmation?.volumeZScore ?? 0)>=1 && location<0.5) severe.push("Heavy volume with weak recovery");
  if (r.hasTarget1Room === false) severe.push("Room to Target 1 not established");
  if (r.rolloverQuality === "MARGINAL") conflicts.push("Small channel rise");
  if (r.sequentialEvidence?.context?.higherTimeframeTrend === "BEARISH") conflicts.push("Higher timeframe bearish");
  if (demand === null) conflicts.push("Volume baseline unavailable");
  else if (c.volume < median) conflicts.push("Below median volume");
  const jump = prior.concat(c).some((bar,j,a)=>j>0 && Math.abs(bar.open/a[j-1].close-1)>=0.25);
  if (jump) severe.push("Large price discontinuity: check corporate actions");
  const unverified = jump || r.providerConsensus === "DIVERGED" ||
    !["VERIFIED","SESSION_WINDOW_COMPLETE"].includes(r.tradeDiagnostics?.dataQuality ?? "");
  const permission = r.executionQuality?.status === "SKIP" ? "SKIP" : unverified ? "UNVERIFIED" :
    severe.length || r.executionQuality?.status !== "EXECUTABLE" ? "REVIEW RISK" : "WAIT FOR TRIGGER";
  const trigger = ticksToPrice(Math.ceil((c.high+Math.max(r.tickSize,atr*0.1))/r.tickSize-1e-9),r.tickSize);
  const swing = latestKnownSwingHigh(rows,i);
  const structuralTrigger = swing === null ? null : ticksToPrice(ticks(swing)+1,r.tickSize);
  return { stage: developing ? "R3 Developing" : rejection ? "R2 Rejection" : "R1 Candidate",
    permission, contradiction: severe.length ? "HIGH" : conflicts.length ? "MODERATE" : "LOW",
    reasons: [...severe,...conflicts], demand, acceleration, reclaim, trigger,
    swing, structuralTrigger, period: r.autoPeriod };
}

export function executionReview(r: BuyRecommendation, open: number, slippageBps: number, feeBps: number) {
  if (![open,slippageBps,feeBps].every(Number.isFinite) || open<=0 || slippageBps<0 || feeBps<0 ||
      slippageBps>=10000 || feeBps>=10000) return null;
  const tick = r.tickSize;
  const entry = ticksToPrice(Math.ceil(open*(1+slippageBps/10000)/tick-1e-9),tick);
  const exit = ticksToPrice(Math.floor(r.stop*(1-slippageBps/10000)/tick+1e-9),tick);
  if (open<=r.stop || entry>=r.target1 || exit<=0) return {status:"SKIP",entry};
  const risk = entry-exit+(entry+exit)*feeBps/10000;
  const reward = r.target1-entry-(entry+r.target1)*feeBps/10000;
  return {entry,risk,netR:reward/risk,status:reward<=0 ? "SKIP" :
    risk*100/entry>policy.wideStopRiskPercent || reward<risk ? "REVIEW RISK" : "PRICE CHECK PASSED"};
}
