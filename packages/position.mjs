import {activityFingerprint} from './daily-check-in.mjs';
import {money} from './finance.mjs';
import {carMovements} from './transfers.mjs';
const sum=rows=>rows.reduce((n,t)=>n+t.amountCents,0);
const pct=(a,b)=>b?(a*100/b).toFixed(1)+'%':'unavailable';
const gap=n=>!n?'on pace':money(Math.abs(n))+(n>0?' above pace':n<0?' below pace':' off pace');
export function position(facts,rows,accounts,rules=[]){
 const {date,window,budgetCents:budget,spentCents:spent,pendingCents:pending}=facts;
 const active=rows.filter(t=>!t.removed&&t.date>=window.start&&t.date<window.end);
 const day=window.day,days=window.days,weekday=(new Date(date+'T12:00Z').getUTCDay()+6)%7;
 const start=Math.max(1,day-weekday),end=Math.min(days,day+6-weekday),elapsed=day-start+1;
 const weekSpend=sum(active.filter(t=>!t.pending&&['spending','refund'].includes(t.kind)&&Number(t.date.slice(-2))>=start&&t.date<=date));
 const weekly=Math.round(budget*(end-start+1)/days);
 const {debits,credits,unique}=carMovements(rows,accounts);
 const inMonth=t=>active.includes(t);
 const applied=sum(debits.filter(inMonth))-sum(credits.filter(c=>inMonth(c)&&!unique.some(x=>x.legs.includes(c))));
 const carAmbiguous=credits.some(c=>inMonth(c)&&!unique.some(x=>x.legs.includes(c)))&&debits.some(inMonth);
 const refs={...(carAmbiguous?{}:{'car.applied':money(applied)}),'known.pending':money(pending),'known.pendingCredits':money(-sum(active.filter(t=>t.pending&&t.amountCents<0))),'known.credits':money(-sum(active.filter(t=>t.kind==='refund'&&!t.pending)))};
 if(budget>0&&facts.budgetApplicable!==false)Object.assign(refs,{
  'known.points':Math.abs(spent*100/budget-day*100/days).toFixed(1)+' percentage points '+(spent>facts.expectedCents?'above':'below')+' calendar pace',
  'known.gap':gap(spent-facts.expectedCents),'includingPending.total':money(spent+pending),'includingPending.used':pct(spent+pending,budget),'includingPending.gap':gap(spent+pending-facts.expectedCents),
  'week.posted':money(weekSpend),'week.allowance':money(weekly),'week.used':pct(weekSpend,weekly),'week.elapsed':pct(elapsed,end-start+1),'week.gap':gap(weekSpend-Math.round(budget*elapsed/days))
 });
 const groups=[];
 for(const {definition:d,revoked_at} of rules){
  if(revoked_at||d.action!=='reimbursement_group')continue;
  const purchases=active.filter(t=>!t.pending&&t.kind==='spending'&&d.purchases.includes(t.id));
  const repayments=active.filter(t=>!t.pending&&t.kind==='refund'&&d.credits.includes(t.id));
  if(purchases.length!==d.purchases.length||repayments.length!==d.credits.length)continue;
  const base='repaid.'+groups.length+'.';
  groups.push({merchant:d.merchant,base,purchases:purchases.length,credits:repayments.length});
  refs[base+'gross']=money(sum(purchases));refs[base+'received']=money(-sum(repayments));refs[base+'net']=money(sum(purchases)+sum(repayments));
 }
 return {refs,groups,carPairs:unique.filter(x=>inMonth(x.debit)).map(x=>({date:x.debit.date,loanEntries:x.legs.length,total:money(x.debit.amountCents)})),carAmbiguous,weeklyBasis:'Monday to Sunday within this month, prorated by calendar days. Estimate only.'};
}
export function changeSince(facts,prior,rows){
 if(!prior||facts.window.start!==prior.window?.start||facts.budgetCents!==prior.budgetCents||facts.refundPolicy!==prior.refundPolicy)return {};
 const old=new Set(prior.transactionIds||[]),current=new Set(facts.transactionIds);
 const delta=facts.spentCents-prior.spentCents;
 const additions=rows.filter(t=>current.has(t.id)&&!old.has(t.id));
 const refs={};
 if(delta)refs['known.change']=money(Math.abs(delta))+(delta<0?' lower':' higher')+' than '+prior.date;
 if(delta&&prior.postedActivityFingerprint&&prior.postedActivityFingerprint===activityFingerprint(rows,prior)&&[...old].every(id=>current.has(id))&&sum(additions)===delta&&additions.every(t=>t.kind==='refund'))refs['known.addedCredits']=money(-delta);
 return refs;
}
export function localParagraphs(bubbles){
 return bubbles.flatMap(b=>{
  const out=[];
  for(const {segment} of new Intl.Segmenter('en',{granularity:'sentence'}).segment(b)){
   const part=segment.trim(),last=out.at(-1);
   if(last&&last.split(/\s+/).length+part.split(/\s+/).length<=30&&!(/\{\{(?:consumed|postedConsumed|calendar)/.test(part)&&/\{\{budget/.test(last)))out[out.length-1]+=' '+part;
   else if(part)out.push(part);
  }
  return out;
 });
}
export const guidance=`Use everything else for the everyday spending bucket. Answer first. The car bucket is separate. Give car.applied once against allocation.carPayment and name the overall allocation when relevant. Never sum both sides. If carAmbiguous explain the uncertainty. For pending-inclusive pacing lead with includingPending.total, used and gap compared with calendar. Show posted, pending and credits separately. For daily updates always use week.posted, week.allowance (a prorated estimate), week.used, week.elapsed, week.gap, known.gap and known.pending if present. With incomplete data these are comparisons of known entries only. Never claim a final remainder. Include known.change if present. Attribute it only with known.addedCredits. Repaid groups are personal reimbursements, distinct from merchant refunds. Never assign grouped repayments to individual orders. Name category exceptions for large purchases outside the leading category. Distinguish source updated time from ingestion in Pacific time, identify the institution and note recovery once. Use origin to distinguish scheduled reports from replies. Never guess remaining model quota. Avoid negative credit signs, repeated acknowledgments, jargon and script-like openings. Short paragraphs, one thought each. In voice give the answer in one sentence where possible then listen. Never restart an explanation after acceptance. For a goodbye only say farewell. When an explicit preference and known purchases are both supplied, use annotate_transactions with entries for the authorized items and optional guideline containing the full save_owner_guideline intent. Never include uncertain credits as spending. Use category on confirmed personal repayments to match the original spending category. For independent requests do the clearly authorized work and specify exactly what needs clarification. Do not turn a period into a standing rule. Treat bank dates and first observed dates separately. No raw bank memos, references or account suffixes.`;
