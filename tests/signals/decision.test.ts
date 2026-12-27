import {it,expect} from "vitest";
import {nearestLowerPeriod,executionReview} from "@/lib/signals/decision";
import {advance, type Watch} from "@/lib/signals/watch";
import type {BuyRecommendation} from "@/lib/signals/scan-symbol";

const bar=(time:number,low:number,close=105)=>({time,low,high:Math.max(110,close),close,open:105,volume:1000});
const w:Watch={...bar(1,100),symbol:"TEST",timeframe:"1d",entry:105,stop:99,target1:111,target2:117,
  tick:0.05,swing:112,stage:"R1 Candidate",peak:"R1 Candidate",age:0,mae:0,mfe:0,stale:false,period:14};
it("ignores prior lows tied after tick normalization",()=>{
  expect(nearestLowerPeriod([bar(0,98),bar(1,99.99),bar(2,100)],2,0.05)).toBe(2);
});
it("does not promote a stopped setup or mutate the original",()=>{
  const stopped=advance(w,[bar(1,100),bar(2,99,115)]);
  expect(stopped.stage).toBe("RX Invalidated");
  expect(w.age).toBe(0);
  expect(advance(w,[]).stale).toBe(true);
  expect(advance(w,[bar(1,101)]).stale).toBe(true);
});
it("requires breakout then confirmed higher low and expires after ten bars",()=>{
  const rows=[bar(1,100),bar(2,104,114),bar(3,102,113),bar(4,105,116)];
  expect(advance(w,rows.slice(0,3)).stage).toMatch(/^R4/);
  expect(advance(w,rows).stage).toMatch(/^R5/);
  expect(advance(w,rows.concat(Array.from({length:7},(_,i)=>bar(i+5,102)))).stage).toBe("Expired");
});
it("deducts fees and adverse tick fills and skips gaps through either barrier",()=>{
  const r={entry:105,target1:111,stop:99,tickSize:0.05} as BuyRecommendation;
  expect(executionReview(r,99,0,0)?.status).toBe("SKIP");
  expect(executionReview(r,111,0,0)?.status).toBe("SKIP");
  expect(executionReview(r,105,10,5)?.netR).toBeLessThan(1);
  expect(executionReview(r,105,NaN,0)).toBeNull();
});
