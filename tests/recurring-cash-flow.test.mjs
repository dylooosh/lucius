import test from'node:test';import assert from'node:assert/strict';
import{inferRecurringFlows,inferredCashFlow,recurrenceRefs}from'../packages/recurring-cash-flow.mjs';import{cashFlowRiskEligible,recheckCashFlowAction}from'../packages/cash-flow-alerts.mjs';import{simulateCashFlow,simulationRefs}from'../packages/cash-flow-simulation.mjs';
const now='2026-11-30T20:00:00Z',accounts=[{id:'checking',label:'Fixture Checking',coverage:{type:'depository',subtype:'checking',providerPresent:true}}];
const tx=(id,date,amountCents,merchant,kind='spending')=>({id,date,accountId:'checking',amountCents,merchant,kind,currency:'USD',pending:false,...(kind==='income'?{raw:{personal_finance_category:{primary:'INCOME',detailed:'INCOME_SALARY',confidence_level:'HIGH'}}}:{})});
const history=[...['2026-09-15','2026-09-30','2026-10-15','2026-10-30','2026-11-13','2026-11-30'].map((date,i)=>tx('pay-'+i,date,-(230000+i%2*5000),'Fixture Employer Payroll','income')),...['2026-09-01','2026-10-01','2026-11-01'].map((date,i)=>tx('rent-'+i,date,100000+i*5000,'Fixture Property','rent'))];
const balances=[{accountId:'checking',snapshotId:'cached-snapshot',currency:'USD',availableCents:50000,currentCents:50000,observedAt:now,providerUpdatedAt:null,stale:false}];
const policy={enabled:true,textThresholdCents:12000,callThresholdCents:26000,thresholdComparison:'strictly_greater_than',quietHours:{timeZone:'America/Los_Angeles',startMinute:0,endMinute:420},quietHoursBypass:false,excludedKinds:['rent','credit_card_payment','car_payment','internal_transfer','savings_transfer'],activatedAt:'2026-09-01T00:00Z',callCap:3,callCooldownMs:3600000};
test('A sustained payroll change updates the central estimate while retaining historical uncertainty and evidence',()=>{
 const dates=['2026-09-15','2026-09-30','2026-10-15','2026-10-30','2026-11-13','2026-11-30'];
 const learn=amounts=>inferRecurringFlows({transactions:dates.map((date,i)=>tx('pay-change-'+i,date,-amounts[i],'Fixture Payroll','income')),accounts,now}).patterns[0];
 const raised=learn([140000,141000,139000,230000,230001,229999]);
 assert.equal(raised.amountCents,230000);assert.equal(raised.amountBasis,'recent_stable_payroll');assert.equal(raised.minimumCents,139000);assert.equal(raised.observations,6);assert.equal(raised.confirmed,false);
 const reduced=learn([230000,230001,229999,140000,141000,139000]);assert.equal(reduced.amountCents,140000);
 const bonus=learn([140000,140000,140000,140000,140000,300000]);assert.equal(bonus.amountBasis,'historical_median');assert.equal(bonus.amountCents,140000);
});
test('Variable payroll and rent become evidence-backed estimates without fixed dates or confirmed schedule mutations',()=>{
 const before=JSON.stringify(history),learning=inferRecurringFlows({transactions:history,accounts,now});assert.equal(learning.patterns.length,2);
 const salary=learning.patterns.find(p=>p.entryType==='income');assert.equal(salary.cadence,'semimonthly');assert.equal(salary.minimumCents,230000);assert.equal(salary.maximumCents,235000);assert.equal(salary.confirmed,false);
 const forecasts=inferredCashFlow({learning,accounts,balances,transactions:history,now}),f=forecasts[0];assert.equal(f.certain,false);assert.equal(f.usable,true);assert.equal(f.estimated,true);assert.equal(f.basis,'estimated_recurring_cached_available_balance');assert.ok(f.pessimisticLowestCents<0);assert.equal(JSON.stringify(history),before);assert.ok(Object.keys(recurrenceRefs(learning)).length);
 assert.ok(f.estimatedInputs.flows.every(e=>!e.confirmed&&e.earliest<=e.date&&e.latest>=e.date));
});
test('Incoming transfers, refunds, irregular shopping and obsolete payment patterns do not become expected salary or bills',()=>{
 const rows=[...['2026-09-15','2026-10-15','2026-11-15'].map((date,i)=>tx('transfer-'+i,date,-200000,'Fixture Transfer','internal_transfer')),...['2026-11-01','2026-11-08','2026-11-15'].map((date,i)=>tx('shopping-'+i,date,1500+i*100,'Fixture Cafe')),...['2026-01-01','2026-02-01','2026-03-01'].map((date,i)=>tx('old-'+i,date,10000,'Expired Subscription'))];
 assert.equal(inferRecurringFlows({transactions:rows,accounts,now}).patterns.length,0);
});
test('Pending recurring debits are not charged twice against available balance, while current-balance uncertainty remains explicit',()=>{
 const pending=tx('pending-rent','2026-11-30',110000,'Fixture Property','rent');pending.pending=true;
 const transactions=[...history,pending],learning=inferRecurringFlows({transactions,accounts,now});
 const available=inferredCashFlow({learning,accounts,balances,transactions,now})[0];assert.equal(available.estimatedInputs.flows.some(f=>f.label==='Fixture Property'&&f.date==='2026-12-01'),false);
 const current=inferredCashFlow({learning,accounts,balances:[{...balances[0],availableCents:null}],transactions,now})[0];assert.equal(current.estimatedInputs.pendingDebitAllowanceCents,110000);assert.equal(current.basis,'estimated_recurring_cached_current_balance');assert.ok(current.pessimisticLowestCents<current.optimisticLowestCents);
});
test('Estimated shortfalls can text, but calls need strong patterns and a deficit even under the favorable scenario',()=>{
 const learning=inferRecurringFlows({transactions:history,accounts,now}),f=inferredCashFlow({learning,accounts,balances,transactions:history,now})[0];assert.equal(cashFlowRiskEligible(f,policy,now),true);
 const args={event:{status:'open',evidence:{accountId:'checking',lowestDate:f.pessimisticLowestDate}},question:{state:'open'},policy,forecast:f,sourceFresh:true,now,callsOptOut:false,callsToday:0,callCap:3,lastCallAt:null,callCooldownMs:3600000};
 assert.equal(recheckCashFlowAction(args).call,true);assert.equal(recheckCashFlowAction({...args,forecast:{...f,optimisticLowestCents:100}}).call,false);assert.equal(recheckCashFlowAction({...args,forecast:{...f,confidence:'low'}}).call,false);assert.equal(recheckCashFlowAction({...args,callsToday:3}).call,false);
});
test('Hypothetical transfers use the learned timeline read-only and preserve estimated status and range',()=>{
 const learning=inferRecurringFlows({transactions:history,accounts,now}),f=inferredCashFlow({learning,accounts,balances,transactions:history,now})[0];
 const context={linkedAccounts:accounts,cashFlow:{accounts:[f]},balances};const before=JSON.stringify(context);
 const result=simulateCashFlow(context,{type:'simulate_cash_flow',accountId:'checking',transferCents:10000,transferDate:'2026-11-30',through:'2026-12-15'},{now});
 assert.equal(result.readOnly,true);assert.equal(result.certain,false);assert.equal(result.estimated,true);assert.equal(result.available,true);assert.ok(result.pessimisticLowestCents<=result.optimisticLowestCents);assert.ok(simulationRefs(result)['scenario.lowest']);assert.equal(JSON.stringify(context),before);
});

import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';import{buildFinancialContext,planReply}from'../packages/conversation.mjs';
test('Owner-authorized learning supplies named estimated facts to GPT without creating confirmed schedules or exposing duplicate scenario inputs',async()=>{
 const db=new PGlite();try{
  for(const file of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000,cashFlowInference:{enabled:true},accountCoverageConfirmed:true}]);
  await db.query("INSERT INTO plaid_items(owner_id,id,initialized,ingested_at,provider_updated_at) VALUES('owner','item',true,now(),now())");
  await db.query("INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','checking','item','Fixture Checking',$1)",[accounts[0].coverage]);
  const instant=new Date().toISOString(),today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(instant)),d=new Date(today+'T00:00Z'),month=d.getUTCMonth(),year=d.getUTCFullYear();
  for(let i=Number(today.slice(8))>=15?0:1;i<(Number(today.slice(8))>=15?3:4);i++){const date=new Date(Date.UTC(year,month-i,15)).toISOString().slice(0,10),t=tx('fixture-salary-'+i,date,-200000-i*1000,'Fixture Employer','income');await db.query('INSERT INTO transactions(owner_id,item_id,id,data) VALUES(\'owner\',\'item\',$1,$2)',[t.id,t]);}
  await db.query("INSERT INTO balance_snapshots(owner_id,id,data) VALUES('owner','snapshot',$1)",[{...balances[0],observedAt:instant}]);
  const owner=(await db.query('SELECT * FROM owners')).rows[0],built=await buildFinancialContext({db,owner});
  assert.equal(built.context.recurringCashFlow.patterns.length,1);assert.equal(built.context.cashFlow.accounts[0].estimated,true);assert.equal(built.context.cashFlow.accounts[0].certain,false);
  let packet;const infer=async(_auth,request)=>{packet=JSON.parse(request.input[1].content);return {output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['Based on the recurring deposits, I estimate the next one at about {{recurrence.'+built.context.recurringCashFlow.patterns[0].id+'.typical}}. It can vary.'],question_ids:[],intent_json:null})}]}]};};
  const result=await planReply({db,owner,message:'Estimate the next paycheck from history, without fixed date confirmation',infer});assert.match(result.reply,/estimate/);assert.equal(result.intent,null);assert.equal(packet.data.cashFlow.accounts[0].estimatedInputs,undefined);
  assert.equal((await db.query('SELECT count(*) FROM forecast_income')).rows[0].count,0);assert.equal((await db.query('SELECT count(*) FROM obligations')).rows[0].count,0);
 }finally{await db.close();}
});
