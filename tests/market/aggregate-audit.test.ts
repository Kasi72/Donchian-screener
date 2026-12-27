import {it,expect} from "vitest";
import {auditAggregates} from "@/lib/market/aggregate-audit";
const row=(day:number)=>({time:Date.UTC(2026,7,day,3,45),open:100,high:102,low:99,close:101,volume:100});
it("verifies every session of a full week, not merely its observed endpoints",()=>{
 const rows=[3,4,5,6,7].map(row);
 expect(auditAggregates(rows,[rows[0]],"1wk")[0].complete).toBe(true);
 expect(auditAggregates(rows.slice(1),[rows[1]],"1wk")[0].complete).toBe(false);
 expect(auditAggregates(rows.filter((_,i)=>i!==2),[rows[0]],"1wk")[0].complete).toBe(false);
 expect(auditAggregates([...rows,rows[0]],[rows[0]],"1wk")[0].complete).toBe(false);
});
it("does not certify a partial month or an unsupported year",()=>{
 expect(auditAggregates([row(3)],[row(3)],"1mo")[0].complete).toBe(false);
 const r={...row(3),time:Date.UTC(2030,7,3)};
 expect(auditAggregates([r],[r],"1mo")[0].unsupported).toBeGreaterThan(0);
});
