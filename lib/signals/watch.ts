import type { Candle, Timeframe } from "@/lib/market/provider";
import type { ScanItemResult } from "./scan-symbol";
import { priceToTicks } from "./ticks";

export interface Watch {
  symbol:string; timeframe:Timeframe; time:number; low:number; high:number; close:number; open:number;
  entry:number; stop:number; target1:number; target2:number; tick:number; swing:number|null;
  stage:string; peak:string; age:number; mae:number; mfe:number; stale:boolean; period:number;
}
export const key = "donchian:watch:v1";
export function loadWatch(): Watch[] {
  const rows = JSON.parse(localStorage.getItem(key) ?? "[]");
  if (!Array.isArray(rows)) return [];
  return rows.filter(w=>w && typeof w.symbol==="string" && typeof w.stage==="string" &&
    typeof w.peak==="string" && [w.time,w.low,w.high,w.close,w.open,w.stop,w.entry,w.target1,w.target2,w.tick,w.age,w.mae,w.mfe,w.period].every(Number.isFinite) &&
    w.tick>0 && (w.swing===null || Number.isFinite(w.swing))).slice(-500);
}
export function advance(w:Watch, rows:Candle[]=[]):Watch {
  if (["RX Invalidated","Expired"].includes(w.stage)) return w;
  if (!Array.isArray(rows) || rows.some((c,j)=>!c || ![c.time,c.open,c.high,c.low,c.close].every(Number.isFinite) ||
    (j>0 && c.time<=rows[j-1].time))) return {...w,stale:true};
  const i = rows.findIndex(c=>c.time===w.time);
  const t = (p:number)=>priceToTicks(p,w.tick);
  if (i<0 || rows.length-1-i<w.age || (["open","high","low","close"] as const).some(k=>t(rows[i][k])!==t(w[k])))
    return {...w,stale:true};
  const next = {...w, stale:false};
  let breakout = -1;
  for(let j=i+1;j<rows.length && j<=i+10;j++){
    const c=rows[j];
    next.age=j-i;
    next.mae=Math.max(next.mae,w.entry-c.low);
    next.mfe=Math.max(next.mfe,c.high-w.entry);
    if(t(c.low)<=t(w.stop)){next.stage="RX Invalidated";break;}
    const above=t(c.close)>t(w.high);
    if(above && w.swing!==null && t(c.close)>t(w.swing)){
      if(breakout<0) breakout=j;
      const pivot=rows[j-1];
      if(j>=breakout+2 && t(pivot.low)>t(w.low) && pivot.low<rows[j-2].low && pivot.low<c.low &&
        t(pivot.close)>t(w.swing)) next.stage="R5 Higher low";
      else if(!next.stage.startsWith("R5")) next.stage="R4 Structure break";
    } else {
      breakout=-1;
      next.stage=above?"R3 High reclaimed":"R1 Watching";
    }
    if(next.stage.slice(0,2)>next.peak.slice(0,2)) next.peak=next.stage;
    if(next.age===10) next.stage="Expired";
  }
  return next;
}
export function updateWatch(saved:Watch[], results:ScanItemResult[], timeframe:Timeframe){
  const bySymbol=new Map(results.map(row=>[row.symbol,row]));
  const list=saved.map(w=>w.timeframe===timeframe && bySymbol.has(w.symbol)?advance(w,bySymbol.get(w.symbol)?.followup):w);
  for(const {recommendation:r} of results){
    if(!r?.decision || r.timeframe!==timeframe || list.some(w=>w.timeframe===timeframe && w.symbol===r.symbol && w.time===r.signalTime)) continue;
    list.push({symbol:r.symbol,timeframe,time:r.signalTime,low:r.signalLow!,high:r.signalHigh!,open:r.signalOpen!,close:r.signalClose!,
      entry:r.entry,stop:r.stop,target1:r.target1,target2:r.target2,tick:r.tickSize,swing:r.decision.swing,period:r.autoPeriod,
      stage:r.decision.stage,peak:r.decision.stage,age:0,mae:0,mfe:0,stale:false});
  }
  return list.slice(-500);
}
