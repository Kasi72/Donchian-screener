import type { Candle } from "./provider";
import { NSE_TRADING_CALENDAR } from "./nse-session";

/** Validate each complete aggregate against every scheduled daily session.
 * Unknown calendar dates are unverified, not silently treated as holidays.
 */
export function auditAggregates(daily:readonly Candle[], aggregates:readonly Candle[], timeframe:"1wk"|"1mo") {
  const dayMs=86400000;
  const localDay=(time:number)=>Math.floor((time+330*60000)/dayMs)*dayMs;
  const dates=new Map<number,number>();
  for(const row of daily) dates.set(localDay(row.time),(dates.get(localDay(row.time))??0)+1);
  return aggregates.map(bar=>{
    const day=localDay(bar.time), d=new Date(day);
    const start=timeframe==="1mo"?Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1):
      day-((d.getUTCDay()+6)%7)*dayMs;
    const end=timeframe==="1mo"?Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1):start+7*dayMs;
    let expected=0, observed=0, unsupported=0, invalid=0;
    for(let t=start;t<end;t+=dayMs){
      const date=new Date(t);
      const session=NSE_TRADING_CALENDAR.sessionFor({year:date.getUTCFullYear(),month:date.getUTCMonth()+1,day:date.getUTCDate()});
      if(session.kind==="UNSUPPORTED"||session.kind==="FALLBACK") unsupported++;
      const count=dates.get(t)??0;
      if(session.windows){expected++;if(count===1)observed++;}
      if(count>1 || count>0 && session.kind==="CLOSED") invalid++;
    }
    return {time:bar.time,complete:unsupported===0 && expected>0 && expected===observed && invalid===0,
      expected,observed,unsupported,invalid};
  });
}
