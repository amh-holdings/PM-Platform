// Deterministic, reviewable planning. No AI service or inferred jurisdiction durations.
export type PhaseInputs={engineering:number;permitReview:number;permitCycles:number;trackerOrder:number;trackerLead:number;electricalOrder:number;electricalLead:number;civil:number;mechanical:number;electrical:number;commissioning:number;closeout:number;electricalLag:number};
export function planBid(i:PhaseInputs){
 const valid=[i.engineering,i.permitReview,i.permitCycles,i.trackerOrder,i.trackerLead,i.electricalOrder,i.electricalLead,i.civil,i.mechanical,i.electrical,i.commissioning,i.closeout,i.electricalLag].every(v=>Number.isFinite(v)&&v>=0&&v<=520)&&Number.isInteger(i.permitCycles)&&i.electricalLag<=i.civil+i.mechanical;
 if(!valid)throw new Error("Check nonnegative durations, whole review cycles and electrical start lag.");
 const build=(cycles:number)=>{
 const permitEnd=i.engineering+i.permitReview*cycles;
 const start=Math.max(permitEnd,i.trackerOrder+i.trackerLead,i.electricalOrder+i.electricalLead-i.electricalLag);
 const mech=start+i.civil, elec=start+i.electricalLag, cod=Math.max(mech+i.mechanical,elec+i.electrical)+i.commissioning;
 const finish=cod+i.closeout;
 return {precon:start,construction:cod-start,closeout:i.closeout,cod,finish,rows:[
 {name:"Engineering",start:0,end:i.engineering},{name:"Permitting",start:i.engineering,end:permitEnd},{name:"Tracker / piles procurement",start:i.trackerOrder,end:i.trackerOrder+i.trackerLead},{name:"Electrical equipment procurement",start:i.electricalOrder,end:i.electricalOrder+i.electricalLead},{name:"Civil",start,end:mech},{name:"Mechanical",start:mech,end:mech+i.mechanical},{name:"Electrical",start:elec,end:elec+i.electrical},{name:"Commissioning",start:cod-i.commissioning,end:cod},{name:"Closeout",start:cod,end:finish}]};
 };
 return {pricing:build(i.permitCycles),owner:build(i.permitCycles+1)};
}
export function offsetDate(date:string,weeks:number){const t=Date.parse(date+"T00:00:00Z");return Number.isFinite(t)?new Date(t+Math.round(weeks*7)*86400000).toISOString().slice(0,10):"";}
export function escalationAllowance(i:{oldIndex:number;newIndex:number;months:number;exposureMonths:number;exposedCost:number}){
 if(![i.oldIndex,i.newIndex,i.months,i.exposureMonths,i.exposedCost].every(Number.isFinite)||i.oldIndex<=0||i.newIndex<=0||i.months<=0||i.months>120||i.exposureMonths<0||i.exposureMonths>120||i.exposedCost<0)throw new Error("Enter positive index values and valid time periods.");
 const annual=Math.pow(i.newIndex/i.oldIndex,12/i.months)-1;
 const growth=Math.max(0,Math.pow(i.newIndex/i.oldIndex,i.exposureMonths/i.months)-1);
 const allowance=Math.round(i.exposedCost*growth*100)/100;
 if(!Number.isFinite(annual)||!Number.isFinite(allowance))throw new Error("Projection exceeds numeric limits.");
 return {annual,growth,allowance};
}
