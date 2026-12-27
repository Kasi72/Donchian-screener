import {it,expect} from "vitest";
import {purgedTrainingObservations,validationReport} from "@/lib/signals/validation-report";
import type {predictionObservation} from "@/lib/signals/prediction-observation";
it("returns no artificial evidence for an empty archive",()=>expect(validationReport([])).toEqual([]));
it("keeps sparse data unvalidated and rejects duplicate signals",()=>{
 const r={symbol:"A",timeframe:"1d",signalTime:1,labelEndTime:null,jointOutcome:null} as ReturnType<typeof predictionObservation>;
 expect(validationReport([r])[0]).toMatchObject({livePromotion:false,matureSignals:0,calibration:{status:"INSUFFICIENT_DATA"}});
 expect(()=>validationReport([r,r])).toThrow("Duplicate");
});
it("purges by each label's actual completion time across timeframes",()=>{
 const start=Date.UTC(2026,0,1);
 const observation=(timeframe:string,signalTime:number,labelEndTime:number|null)=>(
  {symbol:timeframe,timeframe,signalTime,labelEndTime} as ReturnType<typeof predictionObservation>
 );
 const rows=[
  observation("1d",start-10*86400000,start-86400000),
  observation("1wk",start-14*86400000,start),
  observation("1mo",start-40*86400000,start+1),
  observation("1d",start,start-86400000),
  observation("1d",start-2*86400000,null),
 ];
 expect(purgedTrainingObservations(rows,start)).toEqual([rows[0]]);
 expect(()=>purgedTrainingObservations(rows,Number.NaN)).toThrow("test start");
});

