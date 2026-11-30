import{projectTimeline}from'./recurring-cash-flow.mjs';
import {forecast,localDate,monthWindow,money} from './finance.mjs';
export function simulateCashFlow(context,intent,{now=new Date().toISOString()}={}){
 const keys=['type','accountId','transferCents','transferDate','through'];
 if(intent.type!=='simulate_cash_flow'||Object.keys(intent).some(k=>!keys.includes(k))||typeof intent.accountId!=='string'||!Number.isSafeInteger(intent.transferCents)||intent.transferCents<0)throw Error('invalid_cash_flow_scenario');
 monthWindow(intent.transferDate);if(intent.through!=null)monthWindow(intent.through);
 const account=context.linkedAccounts.find(a=>a.id===intent.accountId&&a.coverage.type==='depository'&&a.coverage.subtype==='checking');if(!account)throw Error('invalid_scenario_account');
 const baseline=context.cashFlow.accounts.find(a=>a.accountId===intent.accountId);
 const base={accountId:account.id,label:account.label,transferCents:intent.transferCents,transferDate:intent.transferDate,readOnly:true};
 if(baseline?.estimated&&baseline.usable){
  const through=intent.through||baseline.through;
  if(intent.transferDate<localDate(now)||intent.transferDate<baseline.from||intent.transferDate>through||through>baseline.through)throw Error('scenario_outside_estimated_horizon');
  const input=baseline.estimatedInputs,calculate=(flows,balanceCents)=>projectTimeline({balanceCents,flows,from:baseline.from,through,transferCents:intent.transferCents,transferDate:intent.transferDate});
  const central=calculate(input.flows,input.startingBalanceCents),low=calculate(input.pessimistic,input.startingBalanceCents-input.pendingDebitAllowanceCents),high=calculate(input.optimistic,input.startingBalanceCents);
  return {...base,certain:false,estimated:true,available:true,through,basis:baseline.basis,asOf:baseline.balanceObservedAt,baselineLowestCents:baseline.lowestCents,scenarioLowestCents:central.lowestCents,scenarioLowestDate:central.lowestDate,scenarioEndingCents:central.availableCents,pessimisticLowestCents:low.lowestCents,optimisticLowestCents:high.lowestCents,unscheduledFutureSpendingExcluded:true};
 }
 if(!baseline?.certain)return {...base,certain:false,reason:baseline?.reason||'unconfirmed_forecast_inputs'};
 const through=intent.through||baseline.through;
 if(intent.transferDate<localDate(now)||intent.transferDate<baseline.from||intent.transferDate>through||through>baseline.through)throw Error('scenario_outside_confirmed_horizon');
 const balance=context.balances.find(b=>b.accountId===account.id&&b.snapshotId===baseline.balanceSnapshotId);if(!balance)return {...base,certain:false,reason:'balance_basis_changed'};
 const result=forecast({balanceCents:balance.availableCents,balanceKnown:true,balanceDate:baseline.from,coverageConfirmed:true,through,income:context.cashFlowSchedules.income.filter(e=>e.accountId===account.id),obligations:context.cashFlowSchedules.obligations.filter(e=>e.accountId===account.id),proposedTransferCents:intent.transferCents,proposedTransferDate:intent.transferDate});
 if(!result.certain)return {...base,certain:false,reason:result.reason};
 return {...base,certain:true,through,basis:baseline.basis,asOf:baseline.balanceObservedAt,baselineLowestCents:result.lowestCents,scenarioLowestCents:result.lowestAfterTransferCents,scenarioLowestDate:result.lowestAfterTransferDate,scenarioEndingCents:result.afterTransferCents,unscheduledFutureSpendingExcluded:true};
}
export function simulationRefs(result){
 const refs={'scenario.transfer':money(result.transferCents)};
 if(result.certain||result.estimated&&result.available){refs['scenario.lowest']=money(result.scenarioLowestCents);refs['scenario.shortfallMagnitude']=money(Math.max(0,-result.scenarioLowestCents));refs['scenario.baselineLowest']=money(result.baselineLowestCents);refs['scenario.ending']=money(result.scenarioEndingCents);if(result.estimated){refs['scenario.pessimisticLowest']=money(result.pessimisticLowestCents);refs['scenario.optimisticLowest']=money(result.optimisticLowestCents);}}
 return refs;
}
