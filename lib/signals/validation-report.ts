import type { predictionObservation } from "./prediction-observation";
import { fitPlattCalibration, applyPlattCalibration } from "./calibration";
import { blockBootstrapInterval } from "./statistical-risk";
import { assessPredictionDrift } from "./model-drift";
type Observation = ReturnType<typeof predictionObservation>;
const mean=(x:number[])=>x.length?x.reduce((a,b)=>a+b,0)/x.length:null;
/** Training labels must be fully observable before the test timestamp; this is a candle-time purge, not a calendar-day approximation. */
export function purgedTrainingObservations(records:Observation[],testStart:number) {
  if(!Number.isFinite(testStart)) throw new RangeError("Invalid test start");
  return records.filter(r=>r.signalTime<testStart && r.labelEndTime!==null && r.labelEndTime<testStart);
}
export function validationReport(records:Observation[]) {
  const groups=new Map<string,Observation[]>();
  const ids=new Set<string>();
  for(const r of records){
    const id=r.symbol+"|"+r.timeframe+"|"+r.signalTime;
    if(ids.has(id)) throw new Error("Duplicate observation");
    ids.add(id);
    if(!Number.isFinite(r.signalTime) || (r.labelEndTime!==null && r.labelEndTime<=r.signalTime)) throw new Error("Invalid observation dates");
    const group=groups.get(r.timeframe)??[];group.push(r);groups.set(r.timeframe,group);
  }
  return [...groups].map(([timeframe,rows])=>{
    rows.sort((a,b)=>a.signalTime-b.signalTime);
    const mature=rows.filter(r=>r.jointOutcome!==null && r.labelEndTime!==null);
    const cohorts=[
      ["Baseline",()=>true],["Rejection",(r:Observation)=>r.decision?.stage.startsWith("R2") || r.decision?.stage.startsWith("R3")],
      ["Momentum",(r:Observation)=>(r.decision?.acceleration??0)>0],
      ["Structure",(r:Observation)=>r.breakout!=null],
      ["Contradiction filter",(r:Observation)=>r.decision?.contradiction==="LOW"],
      ["Combined",(r:Observation)=>r.decision?.stage.startsWith("R3") && r.decision.permission==="WAIT FOR TRIGGER"]
    ] as const;
    const comparison=cohorts.map(([name,accept])=>{
      const selected=mature.filter(accept);
      const outcomes=selected.map(r=>name==="Structure"?r.breakout?.t1:r.target1).filter(x=>x!=null);
      const net=outcomes.flatMap(o=>o.netR===null?[]:[o.netR]);
      return {name,signals:selected.length,closed:net.length,coverage:mature.length?selected.length/mature.length:0,
        netExpectancyR:mean(net),targetRate:mean(outcomes.filter(o=>o.netR!==null).map(o=>Number(o.outcome==="TARGET1"))),
        stopRate:mean(outcomes.filter(o=>o.netR!==null).map(o=>Number(o.outcome==="STOP"))),
        confirmationDelay:mean(selected.map(r=>name==="Structure"?r.breakout!.delay:0)),
        stressNetR:name==="Structure"?null:mean(selected.flatMap(r=>r.stressed?.netR==null?[]:[r.stressed.netR])),
        ambiguous:outcomes.filter(o=>o.ambiguousExitBar).length};
    });
    // Same-time cross-sectional rows share a fold. Purge exact forward labels, regardless of bar timeframe.
    const eligible=mature.filter(r=>r.evidenceQualityScore!==null && r.target1.netR!==null);
    const dates=[...new Set(eligible.map(r=>r.signalTime))];
    const predictions:number[]=[], outcomes:(0|1)[]=[], baseline:number[]=[], returns=new Map<number,number[]>();
    let folds=0;
    for(let f=2;f<6;f++){
      const from=dates[Math.floor(dates.length*f/6)], until=dates[Math.floor(dates.length*(f+1)/6)]??Infinity;
      if(from===undefined) continue;
      const train=purgedTrainingObservations(eligible,from);
      const test=eligible.filter(r=>r.signalTime>=from && r.signalTime<until);
      const y=train.map(r=>Number(r.target1.outcome==="TARGET1") as 0|1);
      if(train.length<100 || test.length<30 || new Set(y).size<2) continue;
      const model=fitPlattCalibration(train.map(r=>r.evidenceQualityScore!/100),y);
      const rate=(y.reduce<number>((s,v)=>s+v,0)+1)/(y.length+2);
      folds++;
      for(const r of test){
        predictions.push(applyPlattCalibration(model,r.evidenceQualityScore!/100));
        outcomes.push(Number(r.target1.outcome==="TARGET1") as 0|1);baseline.push(rate);
        const week=Math.floor(r.signalTime/(7*86400000));
        const values=returns.get(week)??[];values.push(r.target1.netR!);returns.set(week,values);
      }
    }
    const brier=(p:number[])=>mean(p.map((v,i)=>(v-outcomes[i])**2));
    const weekly=[...returns.values()].map(v=>mean(v)!);
    const cut=Math.floor(predictions.length*.7);
    const drift=assessPredictionDrift({referenceScores:predictions.slice(0,cut),recentScores:predictions.slice(cut),recentOutcomes:outcomes.slice(cut)});
    return {timeframe,matureSignals:mature.length,censored:rows.length-mature.length,comparison,
      calibration:{status:folds<4?"INSUFFICIENT_DATA":"RESEARCH_ONLY",folds,oosCount:predictions.length,
        brier:brier(predictions),baseRateBrier:brier(baseline),drift,
        weeklyMeanNetRInterval:weekly.length>=5?blockBootstrapInterval(weekly,5):null},
      scope:"Overlapping signal cohorts, not portfolio returns. Conditional T1 probability among entered trades. No per-stock probability interval.",
      livePromotion:false,blockers:["Independent date/adjustment and survivorship audits","Untouched final holdout","Prospective shadow outcomes","Portfolio capacity and execution validation"]};
  });
}

