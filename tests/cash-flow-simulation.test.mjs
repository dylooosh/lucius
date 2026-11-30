import{localDate}from'../packages/finance.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import {simulateCashFlow,simulationRefs} from '../packages/cash-flow-simulation.mjs';
const now='2026-11-27T20:00Z',context={linkedAccounts:[{id:'checking',label:'Synthetic checking',coverage:{type:'depository',subtype:'checking'}}],balances:[{accountId:'checking',snapshotId:'basis',availableCents:38000}],cashFlow:{accounts:[{accountId:'checking',certain:true,from:'2026-11-27',through:'2026-11-30',balanceSnapshotId:'basis',basis:'cached_available_balance',balanceObservedAt:now}]},cashFlowSchedules:{income:[],obligations:[]}};
const intent={type:'simulate_cash_flow',accountId:'checking',transferCents:50000,transferDate:'2026-11-28',through:null};
test('A hypothetical transfer is calculated in code, remains read-only and cannot use another account or unconfirmed horizon',()=>{
 const original=structuredClone(context),result=simulateCashFlow(context,intent,{now});assert.equal(result.scenarioLowestCents,-12000);assert.equal(result.scenarioLowestDate,'2026-11-28');assert.equal(result.readOnly,true);assert.deepEqual(context,original);assert.equal(simulationRefs(result)['scenario.shortfallMagnitude'],'$120.00');
 assert.throws(()=>simulateCashFlow(context,{...intent,accountId:'unowned'},{now}),/invalid_scenario_account/);
 assert.throws(()=>simulateCashFlow(context,{...intent,transferDate:'2026-12-01'},{now}),/outside_confirmed_horizon/);
 const unknown=simulateCashFlow({...context,cashFlow:{accounts:[{accountId:'checking',certain:false,reason:'missing_schedule'}]}},intent,{now});assert.equal(unknown.certain,false);assert.equal(simulationRefs(unknown)['scenario.lowest'],undefined);
});
import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {planReply} from '../packages/conversation.mjs';
test('A later deposit cannot hide the scenario low point',()=>{
 const entry={id:'pay',accountId:'checking',date:'2026-11-30',amountCents:100000,confirmed:true,includedInBalance:false};
 const result=simulateCashFlow({...context,cashFlowSchedules:{income:[entry],obligations:[]}},intent,{now});assert.equal(result.scenarioEndingCents,88000);assert.equal(result.scenarioLowestCents,-12000);
});
test('The conversational read request computes a scenario and returns a grounded reply without saving a transfer',async()=>{
 const db=new PGlite();try{
  for(const file of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  const instant=new Date().toISOString(),date=localDate(instant),through=new Date(Date.parse(date+'T00:00Z')+86400000).toISOString().slice(0,10);
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000,accountCoverageConfirmed:true,cashFlowCoverage:{confirmed:true,accountIds:['checking'],from:date,through,confirmedAt:instant,sourceMessage:'synthetic-coverage'}}]);
  await db.exec("INSERT INTO plaid_items(owner_id,id,initialized,ingested_at,provider_updated_at) VALUES('owner','item',true,now(),now())");
  await db.query("INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','checking','item','Synthetic checking',$1)",[{type:'depository',subtype:'checking',providerPresent:true}]);
  await db.query("INSERT INTO balance_snapshots(owner_id,id,data) VALUES('owner','basis',$1)",[{accountId:'checking',currency:'USD',availableCents:38000,observedAt:instant,providerUpdatedAt:instant}]);
  const owner=(await db.query('SELECT * FROM owners')).rows[0];let calls=0,packet;
  const infer=async(_auth,request)=>{calls++;packet=JSON.parse(request.input[1].content);return {output:[{content:[{type:'output_text',text:JSON.stringify(calls===1?{bubbles:[],question_ids:[],intent_json:JSON.stringify({type:'simulate_cash_flow',accountId:'checking',transferCents:50000,transferDate:through,through:null})}:{bubbles:['That hypothetical {{scenario.transfer}} would put the account {{scenario.shortfallMagnitude}} short.'],question_ids:[],intent_json:null})}]}]};};
  const plan=await planReply({db,owner,message:'What if I transferred from this checking account tomorrow?',infer});
  assert.equal(calls,2);assert.equal(plan.intent,null);assert.equal(packet.data.simulation.scenarioLowestCents,-12000);assert.ok(plan.reply.includes('$120.00'));
  assert.equal((await db.query('SELECT count(*) FROM obligations')).rows[0].count,0);assert.equal((await db.query('SELECT count(*) FROM jobs')).rows[0].count,0);assert.equal((await db.query('SELECT version FROM owners')).rows[0].version,0);
 }finally{await db.close();}
});
