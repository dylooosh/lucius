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
 for(const {id,definition:d,revoked_at} of rules){
  if(revoked_at||d.action!=='reimbursement_group')continue;
  const purchases=active.filter(t=>!t.pending&&t.kind==='spending'&&d.purchases.includes(t.id));
  const repayments=active.filter(t=>!t.pending&&t.kind==='refund'&&d.credits.includes(t.id));
  if(purchases.length!==d.purchases.length||repayments.length!==d.credits.length)continue;
  const base='repaid.'+groups.length+'.';
  groups.push({groupId:id,merchant:d.merchant,base,purchases:purchases.length,credits:repayments.length});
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
 // Preserve authored paragraphs. The only fallback is a clear change of
 // topic between complete budget and pacing sentences. Never split on time.
 return bubbles.flatMap(b=>b.split(/(?<=\{\{budget\}\}[.!?])\s+(?=[^.!?]{0,50}\{\{(?:postedConsumed|consumed|calendar)\}\})/u));
}
export const guidance=`Use the everything else bucket for everyday spending. Mention the separate car allocation only when relevant. Never add both sides of a payment. Use car.applied and explain any actual ambiguity. For a pending-inclusive pacing request lead with includingPending.total, used and gap. Use known.gap for posted-only pace. Treat partial totals as known entries only. Use position.groups and their repaid.* references first for a matching reimbursement question. received is the cumulative amount paid back. net is out of pocket, never assume it is still owed. Do not invent individual shares. Keep merchant refunds and personal repayments distinct internally. Explain the distinction only if it changes the answer. Respect message origin and scheduled vs direct replies. No raw bank memos or references. Never guess remaining provider quota. When an explicit preference and known purchases are both supplied, use annotate_transactions with entries for the authorized items and optional guideline containing the full save_owner_guideline intent. Never include uncertain credits as spending. For an explicit repayment toward an existing position.groups merchant, add reimbursementGroupId using its exact groupId alongside purpose refund in answer_question, annotate_transaction or an annotate_transactions entry. Use only for a unique owner-confirmed match. Never link by amount alone, double count a credit or add a credit already in the group. Use category on confirmed personal repayments to match the original spending category. For independent requests do the clearly authorized work and specify exactly what needs clarification. Do not turn a period into a standing rule. Treat bank dates and first observed dates separately. No raw bank memos, references or account suffixes.`;
