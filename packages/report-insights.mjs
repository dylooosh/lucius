import {assertCents,localDate,categoryAmount} from './finance.mjs';

// These facts describe the reporting period, never an instruction to notify,
// move money, or treat a historical purchase as newly discovered.
export function reportInsights({transactions,facts,previousReport=null,now=new Date().toISOString()}){
 const selected=new Set(facts.transactionIds),included=[];
 for(const tx of transactions){
  if(!selected.has(tx.id))continue;
  if(included.some(row=>row.id===tx.id))throw Error('ambiguous_report_transaction');
  if(tx.removed||tx.pending||tx.date<facts.window.start||tx.date>=facts.window.end||!['spending','refund'].includes(tx.kind))throw Error('invalid_report_transaction');
  included.push(tx);
 }
 if(included.length!==selected.size)throw Error('missing_report_transaction');
 const sum=rows=>rows.reduce((total,tx)=>assertCents(total+assertCents(tx.amountCents)),0);
 if(sum(included)!==facts.spentCents)throw Error('report_total_mismatch');
 const rankedCategories=Object.entries(facts.categories).filter(([,amount])=>amount>0).sort(([a,x],[b,y])=>y-x||a.localeCompare(b)).map(([category,netCents])=>({category,netCents,transactionIds:included.filter(tx=>(tx.category||'Uncategorized')===category).map(tx=>tx.id)}));
 const largestPurchases=included.filter(tx=>tx.kind==='spending'&&tx.amountCents>0).sort((a,b)=>b.amountCents-a.amountCents||a.date.localeCompare(b.date)||a.id.localeCompare(b.id)).slice(0,3).map(tx=>({id:tx.id,date:tx.date,category:tx.category||'Uncategorized',merchant:tx.merchant||'Unknown merchant',amountCents:tx.amountCents,knownAtBaseline:tx.knownAtBaseline===true,budgetShareBps:facts.budgetApplicable!==false&&facts.budgetCents>0?Number((BigInt(tx.amountCents)*10000n+BigInt(facts.budgetCents)/2n)/BigInt(facts.budgetCents)):null}));
 const result={status:facts.complete?'reconciled':'provisional',window:{start:facts.window.start,end:facts.window.end},basis:'posted_spending_net_of_refunds',rankedCategories:rankedCategories.slice(0,3),largestPurchases,refundCreditsCents:-sum(included.filter(tx=>tx.kind==='refund'&&tx.amountCents<0)),budgetVarianceCents:facts.complete?assertCents(facts.spentCents-facts.budgetCents):null,paceDeviationCents:facts.complete?assertCents(facts.spentCents-facts.expectedCents):null,comparison:{available:false,reason:'no_reconciled_previous_report'}};
 if(localDate(now)<facts.window.end||facts.window.day!==facts.window.days)result.comparison.reason='current_period_not_closed';
 else if(!facts.complete)result.comparison.reason='current_period_not_reconciled';
 else if(previousReport?.facts?.complete&&previousReport.facts.refundPolicy===facts.refundPolicy&&previousReport.facts.window?.end===facts.window.start&&previousReport.facts.window.day===previousReport.facts.window.days){
  // The baseline is the last issued review, with its original as-of time.
  // It is deliberately not described as a fresh calculation of that month.
  const prior=previousReport.facts;
  const changes=[...new Set([...Object.keys(prior.categories),...Object.keys(facts.categories)])].map(category=>({category,currentCents:categoryAmount(facts.categories,category),previousCents:categoryAmount(prior.categories,category),changeCents:assertCents(categoryAmount(facts.categories,category)-categoryAmount(prior.categories,category))})).filter(row=>row.changeCents!==0).sort((a,b)=>Math.abs(b.changeCents)-Math.abs(a.changeCents)||a.category.localeCompare(b.category)).slice(0,3);
  result.comparison={available:true,basis:'previously_reported_closed_month',previousPeriod:prior.window.start.slice(0,7),previousReportVersion:Number(previousReport.version),previousReportAsOf:previousReport.created_at,totalChangeCents:assertCents(facts.spentCents-prior.spentCents),categoryChanges:changes};
 }
 return result;
}
