import {forecast,localDate,monthWindow,money} from './finance.mjs';
const validDate=value=>{try{monthWindow(value);return true;}catch{return false;}};
const validTime=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));

// Cash-flow certainty concerns particular accounts and an explicitly confirmed
// horizon. A monthly budget, approximate payday or card statement is not a
// scheduled cash movement. Every inclusion decision is tied to a balance basis.
export function cashFlowContext({accounts,balances,income,obligations,coverage,now=new Date().toISOString()}){
 const today=localDate(now),results=[];
 const provenance=entry=>validTime(entry.confirmedAt)&&Date.parse(entry.confirmedAt)<=Date.parse(now)+60000&&typeof entry.sourceMessage==='string'&&!!entry.sourceMessage.trim();
 for(const account of accounts.filter(a=>a.coverage.type==='depository'&&a.coverage.subtype==='checking')){
  const result={accountId:account.id,label:account.label,certain:false,reason:null};
  const storedBalance=balances.find(b=>b.accountId===account.id);
  const manual=storedBalance?.source==='owner_confirmed';
  const balance=storedBalance?{...storedBalance,providerUpdatedAt:manual?storedBalance.asOf:storedBalance.providerUpdatedAt}:null;
  if(!balance||(manual&&!provenance(balance))||balance.stale||account.coverage.providerPresent===false||balance.currency!=='USD'||!Number.isSafeInteger(balance.availableCents))result.reason='available_balance_unavailable';
  else if(!balance.snapshotId||!validTime(balance.providerUpdatedAt)||!validTime(balance.observedAt)||Date.parse(balance.providerUpdatedAt)>Date.parse(now)+60000||Date.parse(balance.providerUpdatedAt)>Date.parse(balance.observedAt)+60000||Date.parse(balance.observedAt)>Date.parse(now)+60000||Date.parse(now)-Date.parse(balance.providerUpdatedAt)>12*3600000||Date.parse(now)-Date.parse(balance.observedAt)>12*3600000)result.reason='balance_freshness_unconfirmed';
  else if(coverage?.confirmed!==true||!Array.isArray(coverage.accountIds)||!coverage.accountIds.includes(account.id)||!validDate(coverage.from)||!validDate(coverage.through)||coverage.from>localDate(balance.observedAt)||coverage.through<today||!provenance(coverage))result.reason='schedule_coverage_unconfirmed';
  else{
   const from=localDate(balance.observedAt),through=coverage.through;
   const relevant=entries=>entries.filter(e=>!validDate(e.date)||(e.date>=from&&e.date<=through));
   const relevantIncome=relevant(income),relevantObligations=relevant(obligations);
   if([...relevantIncome,...relevantObligations].some(e=>!validDate(e.date)||!e.accountId))result.reason='payment_date_or_account_unconfirmed';
   else{
    const select=entries=>entries.filter(e=>e.accountId===account.id);
    const scopedIncome=select(relevantIncome),scopedObligations=select(relevantObligations);
    if([...scopedIncome,...scopedObligations].some(e=>e.confirmed!==true||!provenance(e)||e.balanceSnapshotId!==balance.snapshotId||typeof e.includedInBalance!=='boolean'))result.reason='payment_or_balance_inclusion_unconfirmed';
    else{
     try{
     const calculated=forecast({balanceCents:balance.availableCents,balanceKnown:true,balanceDate:from,coverageConfirmed:true,income:scopedIncome,obligations:scopedObligations,through});
     Object.assign(result,calculated,{from,through,balanceSnapshotId:balance.snapshotId,balanceObservedAt:balance.observedAt,balanceProviderUpdatedAt:manual?null:balance.providerUpdatedAt,basis:manual?'owner_confirmed_available_balance':'cached_available_balance',shortfall:calculated.certain&&calculated.lowestCents<0});
     }catch{result.reason='invalid_forecast_inputs';}
    }
   }
  }
  results.push(result);
 }
 return {accounts:results,allAccountsCertain:results.length>0&&results.every(r=>r.certain),basis:'confirmed_scheduled_cash_flows_only',unmodeledSpending:'Unscheduled future spending is not included; a positive projection is not a spending allowance.'};
}
export function cashFlowRefs(context){
 const refs={};
 for(const account of context.accounts.filter(a=>a.certain||a.estimated&&a.usable)){
  refs['forecast.'+account.accountId+'.lowest']=money(account.lowestCents);
  refs['forecast.'+account.accountId+'.shortfallMagnitude']=money(Math.max(0,-account.lowestCents));
  refs['forecast.'+account.accountId+'.ending']=money(account.availableCents);
  if(account.estimated){refs['forecast.'+account.accountId+'.pessimisticLowest']=money(account.pessimisticLowestCents);refs['forecast.'+account.accountId+'.optimisticLowest']=money(account.optimisticLowestCents);}
 }
 return refs;
}
