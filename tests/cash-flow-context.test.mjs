import test from 'node:test';import assert from 'node:assert/strict';import {cashFlowContext,cashFlowRefs} from '../packages/cash-flow-context.mjs';
import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import {planReply} from '../packages/conversation.mjs';import {localDate} from '../packages/finance.mjs';
const now='2026-11-27T20:00:00Z';
const account=id=>({id,label:'Synthetic checking '+id,coverage:{type:'depository',subtype:'checking',providerPresent:true}});
const balance=(id,amount)=>({snapshotId:'basis:'+id,accountId:id,availableCents:amount,currentCents:999999,currency:'USD',observedAt:now,providerUpdatedAt:now,stale:false});
const entry=(id,accountId,amountCents,date)=>({id,accountId,amountCents,date,confirmed:true,confirmedAt:now,sourceMessage:'synthetic-confirmation',includedInBalance:false,balanceSnapshotId:'basis:'+accountId});
const args={accounts:[account('a'),account('b')],balances:[balance('a',10000),balance('b',90000)],income:[entry('pay','a',100000,'2026-11-30')],obligations:[entry('card','a',15000,'2026-11-28')],coverage:{confirmed:true,accountIds:['a','b'],from:'2026-11-27',through:'2026-11-30',confirmedAt:now,sourceMessage:'synthetic-coverage'},now};
test('Account-specific forecasts expose the earlier shortfall without pooling another account or a later paycheck',()=>{
 const result=cashFlowContext(args),a=result.accounts.find(a=>a.accountId==='a'),b=result.accounts.find(a=>a.accountId==='b');
 assert.equal(result.allAccountsCertain,true);assert.equal(a.lowestCents,-5000);assert.equal(a.lowestDate,'2026-11-28');assert.equal(a.availableCents,95000);assert.equal(a.shortfall,true);assert.equal(b.lowestCents,90000);
 assert.equal(cashFlowRefs(result)['forecast.a.lowest'],'-$50.00');
});
test('Approximate income, liability amounts and missing account or schedule coverage cannot manufacture a projection',()=>{
 for(const coverage of [undefined,{...args.coverage,confirmed:false},{...args.coverage,accountIds:[]},{...args.coverage,through:'2026-11-26'},{...args.coverage,sourceMessage:null}]){
  const result=cashFlowContext({...args,coverage});assert.equal(result.allAccountsCertain,false);assert.deepEqual(cashFlowRefs(result),{});
 }
 const missingAccount=cashFlowContext({...args,income:[{...args.income[0],accountId:null}]});assert.ok(missingAccount.accounts.every(a=>a.reason==='payment_date_or_account_unconfirmed'));
 const unconfirmed=cashFlowContext({...args,income:[{...args.income[0],confirmed:false}]});assert.equal(unconfirmed.accounts[0].certain,false);assert.equal(unconfirmed.accounts[1].certain,true);
});
test('A current balance never substitutes for unavailable available balance, and a successful ingestion does not establish bank freshness',()=>{
 for(const patch of [{availableCents:null},{providerUpdatedAt:null},{providerUpdatedAt:'2026-11-25T20:00Z'},{stale:true},{currency:'EUR'}]){
  const result=cashFlowContext({...args,balances:[{...args.balances[0],...patch},args.balances[1]]});assert.equal(result.accounts[0].certain,false);assert.equal(cashFlowRefs(result)['forecast.a.lowest'],undefined);
 }
});
test('Inclusion confirmations cannot survive a new balance snapshot or subtract a reflected pending debit twice',()=>{
 const reflected=cashFlowContext({...args,obligations:[{...args.obligations[0],includedInBalance:true}]});assert.equal(reflected.accounts[0].lowestCents,10000);
 const revised=cashFlowContext({...args,balances:[{...args.balances[0],snapshotId:'new-basis'},args.balances[1]]});assert.equal(revised.accounts[0].reason,'payment_or_balance_inclusion_unconfirmed');
 const unknown=cashFlowContext({...args,obligations:[{...args.obligations[0],includedInBalance:undefined}]});assert.equal(unknown.accounts[0].certain,false);
});
test('The conversation reads the exact balance basis and exposes only confirmed forecast amounts to GPT',async()=>{
 const db=new PGlite();try{
  for(const file of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  const instant=new Date().toISOString(),date=localDate(instant);
  const coverage={confirmed:true,accountIds:['a'],from:date,through:date,confirmedAt:instant,sourceMessage:'synthetic-owner-confirmation'};
  await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000,accountCoverageConfirmed:true,cashFlowCoverage:coverage}]);
  await db.exec("INSERT INTO plaid_items(owner_id,id,initialized,ingested_at,provider_updated_at) VALUES('owner','item',true,now(),now())");
  await db.query("INSERT INTO accounts(owner_id,id,item_id,label,coverage) VALUES('owner','a','item','Synthetic checking',$1)",[account('a').coverage]);
  await db.query("INSERT INTO balance_snapshots(owner_id,id,data) VALUES('owner','basis:a',$1)",[{...balance('a',10000),observedAt:instant,providerUpdatedAt:instant}]);
  await db.query("INSERT INTO obligations(owner_id,id,data) VALUES('owner','card',$1)",[{...entry('card','a',15000,date),confirmedAt:instant}]);
  const owner=(await db.query('SELECT * FROM owners')).rows[0];let packet;
  const infer=async(_auth,request)=>{packet=JSON.parse(request.input[1].content);return {output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['The projected low point is {{forecast.a.lowest}}.'],question_ids:[],intent_json:null})}]}]};};
  const plan=await planReply({db,owner,message:'Review the confirmed scheduled cash flow',infer});
  assert.ok(plan.reply.includes('-$50.00'));assert.equal(packet.data.cashFlow.accounts[0].shortfall,true);
  await db.exec("UPDATE balance_snapshots SET id='new-balance-basis'");
  await assert.rejects(planReply({db,owner,message:'Review the cash flow',infer}),/unknown_fact_reference/);
  assert.equal(packet.data.cashFlow.accounts[0].certain,false);assert.equal(packet.renderFacts['forecast.a.lowest'],undefined);
 }finally{await db.close();}
});
